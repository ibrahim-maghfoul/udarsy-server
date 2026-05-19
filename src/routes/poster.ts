import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { r2Client, r2Url } from '../config/r2';
import { config } from '../config';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { authMiddleware, adminMiddleware } from '../middleware/auth';

const router = Router();

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Allowlist for topicId: alphanumeric, hyphens, and underscores only.
// Prevents path traversal (../../etc) in any filesystem operation using topicId.
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
function isSafeId(id: string): boolean {
    return SAFE_ID_RE.test(id);
}

// ─── API Key Management ───────────────────────────────────────────────────────
// Keys are loaded from keys.json (NOT committed to git).
// Place your Infip API keys in udarsy-backend/keys.json as:
//   ["infip-xxxx", "infip-yyyy", ...]
// or as: { "api_keys": ["infip-xxxx", ...] }

const getApiKeys = (): string[] => {
    // Load from environment variable (comma-separated) if set
    const envKeys = process.env.INFIP_API_KEYS;
    if (envKeys) {
        const keys = envKeys.split(',').map(k => k.trim()).filter(Boolean);
        if (keys.length > 0) return keys;
    }
    // Fall back to keys.json file (should not be committed to git)
    try {
        const keysPath = path.join(__dirname, '../../keys.json');
        if (fs.existsSync(keysPath)) {
            const parsed = JSON.parse(fs.readFileSync(keysPath, 'utf8'));
            const keys = Array.isArray(parsed) ? parsed : (parsed.api_keys || []);
            if (keys.length > 0) return keys;
        }
    } catch {
        console.warn('⚠️ Failed to parse keys.json');
    }
    console.error('❌ No Infip API keys found. Set INFIP_API_KEYS env var or create keys.json.');
    return [];
};

let currentKeyIndex = 0;

// ─── GET /trends ──────────────────────────────────────────────────────────────
// Fetch daily trending searches in Morocco from Google Trends RSS

// GET /trends?topic=education   → filtered Google News search RSS
// GET /trends                   → general Morocco top news (same as n8n workflow)
router.get('/trends', async (req: Request, res: Response) => {
    const topic = (req.query.topic as string || '').trim();

    // When a topic is given, use Google News search RSS with Morocco + topic keywords
    // Otherwise fall back to the general Morocco top headlines (n8n workflow approach)
    const url = topic
        ? `https://news.google.com/rss/search?q=${encodeURIComponent(topic + ' Maroc')}&hl=ar&gl=MA&ceid=MA:ar`
        : 'https://news.google.com/rss?hl=ar&gl=MA&ceid=MA:ar';

    try {
        const response = await fetch(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'application/rss+xml, application/xml, text/xml, */*'
            }
        });

        const xml = await response.text();
        if (!xml || xml.length < 100) throw new Error('Empty RSS response');

        // Extract <item> blocks first (avoids matching the feed-level <title>)
        const itemRegex = /<item[\s\S]*?<\/item>/g;
        const items = [...xml.matchAll(itemRegex)].map(m => m[0]);
        if (items.length === 0) throw new Error('No <item> elements in RSS');

        const titleRegex = /<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/;
        const sourceRegex = /<source[^>]*>(.*?)<\/source>/;

        const trends = items.slice(0, 15).map((item, i) => {
            const title  = item.match(titleRegex)?.[1]?.trim() || '';
            const source = item.match(sourceRegex)?.[1]?.trim() || '';
            return { rank: i + 1, title, source };
        }).filter(n => n.title.length > 0);

        if (trends.length === 0) throw new Error('No titles extracted from RSS items');

        res.json({ trends: trends.map(t => t.title), full: trends });
    } catch (error: any) {
        console.warn('⚠️ Google News RSS fetch failed:', error.message);
        res.json({
            trends: [
                'BAC 2025 résultats', 'Concours médecine Maroc', 'ENSA admission',
                'CPGE Maroc', 'Bourse étudiant Maroc', 'Atlas Lions Maroc',
                'Ramadan Maroc', 'Brevet collège résultats', 'Emploi Maroc 2025',
                'Darija apprentissage'
            ],
            full: []
        });
    }
});

// ─── GET /proxy ───────────────────────────────────────────────────────────────
// Proxy an external image with CORS headers (used for canvas compositing)

router.get('/proxy', async (req: Request, res: Response) => {
    try {
        const url = req.query.url as string;
        if (!url) return res.status(400).json({ error: 'url query param required' });

        const response = await fetch(url);
        if (!response.ok) throw new Error(`Upstream ${response.status}`);

        const buffer = Buffer.from(await response.arrayBuffer());
        res.set('Content-Type', response.headers.get('content-type') || 'image/png');
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Cache-Control', 'no-store');
        return res.send(buffer);
    } catch (error: any) {
        return res.status(500).json({ error: error.message });
    }
});

// ─── POST /generate-poster-image ─────────────────────────────────────────────
// provider: 'ghost' (default, uses infip) | 'openai' (uses DALL-E 3)

router.post('/generate-poster-image', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const { prompt, size = '1024x1024', n = 1, model = 'ghost' } = req.body;
        if (!prompt) return res.status(400).json({ error: 'Prompt is required' });

        const numImages = Math.min(parseInt(n as any) || 1, 4);

        // ── OpenAI models ──
        if (model === 'dall-e-2' || model === 'dall-e-3' || model === 'gpt-image-1' || model === 'gpt-image-2') {
            const openaiKey = process.env.OPENAI_API_KEY;
            if (!openaiKey) return res.status(500).json({ error: 'OPENAI_API_KEY not set in backend .env' });

            // dall-e-3 only supports n=1 per call; others support batches
            const batchSize = model === 'dall-e-3' ? 1 : numImages;
            const calls = model === 'dall-e-3' ? numImages : 1;

            const results: { url: string }[] = [];

            for (let i = 0; i < calls; i++) {
                const finalPrompt = prompt;

                const body: Record<string, any> = {
                    model,
                    prompt: finalPrompt,
                    n: batchSize,
                    size: '1024x1024',
                };

                if (model === 'dall-e-3') {
                    body.quality = 'hd';
                    body.style = 'natural';
                    body.response_format = 'url';
                } else if (model === 'dall-e-2') {
                    body.response_format = 'url';
                } else if (model === 'gpt-image-2') {
                    // gpt-image-2: returns base64, supports flexible sizes up to 3840px, quality: low/medium/high/auto
                    body.quality = 'auto';
                    body.size = '1024x1024';
                    body.output_format = 'png';
                } else {
                    // gpt-image-1: returns base64
                    body.quality = 'high';
                }

                const response = await fetch('https://api.openai.com/v1/images/generations', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${openaiKey}`
                    },
                    body: JSON.stringify(body)
                });
                const data = await response.json() as any;
                if (!response.ok) {
                    const msg = data.error?.message || `OpenAI HTTP ${response.status}`;
                    return res.status(500).json({ error: msg });
                }

                for (const img of data.data) {
                    if (img.url) {
                        results.push({ url: img.url });
                    } else if (img.b64_json) {
                        // gpt-image-1 returns base64 — convert to data URL
                        results.push({ url: `data:image/png;base64,${img.b64_json}` });
                    }
                }
            }

            return res.json({ data: results });
        }

        // ── Ghost API (infip) ──
        const generatedImageData: { url: string }[] = [];
        let allKeysExhausted = false;
        let globalLastError: any = null;

        for (let i = 0; i < numImages; i++) {
            if (allKeysExhausted) break;

            const activeApiKeys = getApiKeys();
            if (currentKeyIndex >= activeApiKeys.length) currentKeyIndex = 0;
            let localKeyIndex = currentKeyIndex;
            currentKeyIndex = (currentKeyIndex + 1) % activeApiKeys.length;

            let attempts = 0;
            let imageSuccess = false;
            let consecutiveJsonErrors = 0;

            while (attempts < activeApiKeys.length) {
                const apiKey = activeApiKeys[localKeyIndex];
                try {
                    console.log(`🔄 Attempt ${attempts + 1}/${activeApiKeys.length} key ${apiKey} — image ${i + 1}/${numImages}`);

                    const response = await fetch('https://api.infip.pro/v1/images/generations', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${apiKey}`
                        },
                        body: JSON.stringify({ model: 'img4', prompt, n: 1, size, response_format: 'url' })
                    });

                    let data: any;
                    try { data = await response.json(); consecutiveJsonErrors = 0; }
                    catch {
                        consecutiveJsonErrors++;
                        // If the API returns non-JSON 3 times in a row, the service is down — skip to fallback
                        if (consecutiveJsonErrors >= 3) {
                            console.warn('⚠️ infip API returning non-JSON repeatedly — service appears down, skipping to fallback');
                            allKeysExhausted = true;
                            break;
                        }
                        throw new Error('Invalid JSON from infip API');
                    }

                    if (!response.ok) {
                        const errMsg = data.detail || data.error?.message || data.message || `HTTP ${response.status}`;
                        throw new Error(`API Error ${response.status}: ${errMsg}`);
                    }

                    // Async polling
                    if (data.status === 'pending' && data.task_id) {
                        const pollUrl = data.poll_url || `https://api.infip.pro/v1/tasks/${data.task_id}`;
                        let pollAttempts = 0;
                        let taskFinished = false;

                        while (pollAttempts < 60 && !taskFinished) {
                            pollAttempts++;
                            await new Promise(r => setTimeout(r, 2000));
                            const pollRes = await fetch(pollUrl, { headers: { 'Authorization': `Bearer ${apiKey}` } });
                            const pollData = await pollRes.json() as any;
                            const status = (pollData.status || pollData.state || '').toLowerCase();

                            if (pollRes.ok && (status === 'finished' || status === 'success' || status === 'completed' || pollData.data || pollData.url)) {
                                data = pollData;
                                taskFinished = true;
                            } else if (!pollRes.ok || status === 'failed' || status === 'error') {
                                throw new Error(`Task failed: ${status}`);
                            }
                        }
                        if (!taskFinished) throw new Error('Task polling timed out');
                    }

                    // Normalize output
                    if (data.url && !data.data?.[0]) generatedImageData.push({ url: data.url });
                    else if (data.result?.url) generatedImageData.push({ url: data.result.url });
                    else if (data.results?.[0]?.url) generatedImageData.push({ url: data.results[0].url });
                    else if (data.data?.[0]?.url) generatedImageData.push({ url: data.data[0].url });

                    console.log(`✅ Image ${i + 1} success with key ${localKeyIndex}`);
                    imageSuccess = true;
                    break;

                } catch (error: any) {
                    console.warn(`⚠️ Key ${localKeyIndex} failed: ${error.message}`);
                    globalLastError = error;
                    localKeyIndex = (localKeyIndex + 1) % activeApiKeys.length;
                    attempts++;
                }
            }

            if (!imageSuccess) allKeysExhausted = true;
        }

        if (generatedImageData.length === numImages) {
            return res.json({ data: generatedImageData });
        }

        // Pollinations fallback for missing images
        const missing = numImages - generatedImageData.length;
        console.log(`❌ ${missing}/${numImages} failed all keys. Falling back to Pollinations... (${globalLastError?.message})`);

        const [w, h] = size.split('x');
        const neg = 'frame,border,margin,mockup,centered,drop shadow,vignette,grey edges';
        const fallback = Array.from({ length: missing }).map(() => ({
            url: `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${w}&height=${h}&nologo=true&seed=${Math.floor(Math.random() * 1000000)}&negative=${encodeURIComponent(neg)}`
        }));

        return res.json({ data: [...generatedImageData, ...fallback] });

    } catch (error: any) {
        console.error('Poster generation fatal error:', error);
        return res.status(500).json({ error: error.message });
    }
});

// ─── POST /generate-from-image ───────────────────────────────────────────────
// Image-to-image: downloads sourceImageUrl, sends to OpenAI images/edits with gpt-image-1

router.post('/generate-from-image', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const { sourceImageUrl, sourceImageBase64, prompt, size = '1536x1024' } = req.body;
        if (!prompt) return res.status(400).json({ error: 'prompt is required' });
        if (!sourceImageUrl && !sourceImageBase64) return res.status(400).json({ error: 'sourceImageUrl or sourceImageBase64 is required' });

        const openaiKey = process.env.OPENAI_API_KEY;
        if (!openaiKey) return res.status(500).json({ error: 'OPENAI_API_KEY not set in backend .env' });

        let imgBuffer: Buffer;
        let contentType: string;

        if (sourceImageBase64) {
            // Data URL from local file: "data:image/jpeg;base64,..."
            const match = (sourceImageBase64 as string).match(/^data:([^;]+);base64,(.+)$/);
            if (!match) return res.status(400).json({ error: 'Invalid base64 image format' });
            contentType = match[1];
            imgBuffer = Buffer.from(match[2], 'base64');
        } else {
            // Download from remote URL
            const imgRes = await fetch(sourceImageUrl, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    'Referer': new URL(sourceImageUrl).origin + '/',
                },
            });
            if (!imgRes.ok) return res.status(400).json({ error: `Failed to fetch source image: HTTP ${imgRes.status}` });
            imgBuffer = Buffer.from(await imgRes.arrayBuffer());
            contentType = imgRes.headers.get('content-type') || 'image/jpeg';
        }

        // Build multipart FormData for OpenAI images/edits
        const formData = new FormData();
        formData.append('model', 'gpt-image-1');
        formData.append('prompt', prompt);
        formData.append('n', '1');
        formData.append('size', size);
        formData.append('image', new Blob([imgBuffer], { type: contentType }), 'source.jpg');

        const response = await fetch('https://api.openai.com/v1/images/edits', {
            method: 'POST',
            headers: { Authorization: `Bearer ${openaiKey}` },
            body: formData as any,
        });

        const data = await response.json() as any;
        if (!response.ok) {
            return res.status(500).json({ error: data.error?.message || `OpenAI HTTP ${response.status}` });
        }

        const results = (data.data || [])
            .map((img: any) => ({ url: img.url || (img.b64_json ? `data:image/png;base64,${img.b64_json}` : null) }))
            .filter((r: any) => r.url);

        return res.json({ data: results });
    } catch (error: any) {
        console.error('generate-from-image error:', error);
        return res.status(500).json({ error: error.message });
    }
});

// ─── POST /save-session ───────────────────────────────────────────────────────
// Saves one poster image + upserts session.json metadata under data/content-sessions/{topicId}/

router.post('/save-session', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const { topicId, topic, title, headline, subline, designPrompt, socialCaption, theme, model, language, imageUrl } = req.body;
        if (!topicId || !imageUrl) return res.status(400).json({ error: 'topicId and imageUrl are required' });
        if (!isSafeId(topicId)) return res.status(400).json({ error: 'Invalid topicId format.' });

        const sessionDir = path.join(process.cwd(), '../udarsy-admin/public/data', 'content-sessions', topicId);
        if (!fs.existsSync(sessionDir)) fs.mkdirSync(sessionDir, { recursive: true });

        // Count existing images to get next index
        const existingImages = fs.readdirSync(sessionDir).filter(f => f.endsWith('.png'));
        const imageIndex = existingImages.length + 1;
        const imageName = `poster_${theme}_${imageIndex}.png`;

        // Download image (data URL or remote URL)
        let imageBuffer: Buffer;
        if (imageUrl.startsWith('data:image/')) {
            const base64Data = imageUrl.split(',')[1];
            imageBuffer = Buffer.from(base64Data, 'base64');
        } else {
            const imgRes = await fetch(imageUrl);
            if (!imgRes.ok) throw new Error(`Failed to fetch image: HTTP ${imgRes.status}`);
            imageBuffer = Buffer.from(await imgRes.arrayBuffer());
        }
        fs.writeFileSync(path.join(sessionDir, imageName), imageBuffer);

        // Upsert session.json
        const metaPath = path.join(sessionDir, 'session.json');
        const meta = fs.existsSync(metaPath)
            ? JSON.parse(fs.readFileSync(metaPath, 'utf8'))
            : { topicId, topic, title, headline, subline, designPrompt, model, language, createdAt: new Date().toISOString(), images: [] };

        meta.images.push({ filename: imageName, theme, savedAt: new Date().toISOString() });

        console.log(`[save-session] Topic: ${topicId} | socialCaption received:`, typeof socialCaption, socialCaption ? '(has content)' : '(empty)');
        meta.socialCaption = socialCaption || '';

        fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

        return res.json({ success: true, folder: `/data/content-sessions/${topicId}`, imageName });
    } catch (error: any) {
        console.error('Save session error:', error);
        return res.status(500).json({ error: error.message });
    }
});

// ─── GET /sessions ───────────────────────────────────────────────────────────
// Returns all saved content sessions sorted by newest first

router.get('/sessions', (_req: Request, res: Response) => {
    try {
        const sessionsDir = path.join(process.cwd(), '../udarsy-admin/public/data', 'content-sessions');
        if (!fs.existsSync(sessionsDir)) return res.json({ sessions: [] });

        const folders = fs.readdirSync(sessionsDir).filter(f =>
            fs.statSync(path.join(sessionsDir, f)).isDirectory()
        );

        const sessions = folders
            .map(folder => {
                const metaPath = path.join(sessionsDir, folder, 'session.json');
                if (!fs.existsSync(metaPath)) return null;
                try { return JSON.parse(fs.readFileSync(metaPath, 'utf8')); }
                catch { return null; }
            })
            .filter(Boolean)
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        return res.json({ sessions });
    } catch (error: any) {
        return res.status(500).json({ error: error.message });
    }
});

// ─── DELETE /sessions/:topicId ────────────────────────────────────────────────
// Deletes a session folder and all its contents

router.delete('/sessions/:topicId', authMiddleware, adminMiddleware, (req: Request, res: Response) => {
    try {
        const { topicId } = req.params;
        if (!topicId) return res.status(400).json({ error: 'topicId is required' });
        if (!isSafeId(topicId)) return res.status(400).json({ error: 'Invalid topicId format.' });

        const sessionDir = path.join(process.cwd(), '../udarsy-admin/public/data', 'content-sessions', topicId);
        if (!fs.existsSync(sessionDir)) return res.status(404).json({ error: 'Session not found' });

        fs.rmSync(sessionDir, { recursive: true, force: true });
        return res.json({ success: true });
    } catch (error: any) {
        return res.status(500).json({ error: error.message });
    }
});

// ─── PATCH /sessions/:topicId ─────────────────────────────────────────────────
// Update mutable session fields (caption, etc.)

router.patch('/sessions/:topicId', authMiddleware, adminMiddleware, (req: Request, res: Response) => {
    try {
        const { topicId } = req.params;
        if (!topicId) return res.status(400).json({ error: 'topicId is required' });
        if (!isSafeId(topicId)) return res.status(400).json({ error: 'Invalid topicId format.' });

        const sessionDir = path.join(process.cwd(), '../udarsy-admin/public/data', 'content-sessions', topicId);
        const metaPath = path.join(sessionDir, 'session.json');
        if (!fs.existsSync(metaPath)) return res.status(404).json({ error: 'Session not found' });

        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        const allowed = ['socialCaption', 'caption', 'headline', 'subline', 'topic'];
        for (const key of allowed) {
            if (req.body[key] !== undefined) meta[key] = req.body[key];
        }
        fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));

        return res.json({ success: true });
    } catch (error: any) {
        return res.status(500).json({ error: error.message });
    }
});

// ─── POST /save-poster-image ──────────────────────────────────────────────────

router.post('/save-poster-image', async (req: Request, res: Response) => {
    try {
        const { imageUrl, filename } = req.body;
        if (!imageUrl || !filename) return res.status(400).json({ error: 'imageUrl and filename are required' });

        const imgResponse = await fetch(imageUrl);
        const buffer = Buffer.from(await imgResponse.arrayBuffer());

        const safeFilename = filename.replace(/[^a-z0-9_\-\.]/gi, '_') + '.png';
        const key = `uploads/posters/${crypto.randomUUID()}-${safeFilename}`;

        await r2Client.send(new PutObjectCommand({
            Bucket: config.r2.bucket,
            Key: key,
            Body: buffer,
            ContentType: 'image/png',
        }));

        const url = r2Url(key);
        return res.json({ filename: safeFilename, path: url, url });
    } catch (error: any) {
        console.error('Poster save error:', error);
        return res.status(500).json({ error: error.message });
    }
});

// ─── POST /save-logo-overlay ──────────────────────────────────────────────────

router.post('/save-logo-overlay', async (req: Request, res: Response) => {
    try {
        const { imageUrl, filename } = req.body;
        if (!imageUrl || !filename) return res.status(400).json({ error: 'imageUrl and filename are required' });

        const base64Data = imageUrl.replace(/^data:image\/\w+;base64,/, '');
        const imageBuffer = Buffer.from(base64Data, 'base64');

        const safeFilename = filename.replace(/[^a-z0-9_\-\.]/gi, '_');
        const finalName = safeFilename.endsWith('.png') ? safeFilename : safeFilename + '.png';
        const key = `uploads/posters/logo-overlay/${crypto.randomUUID()}-${finalName}`;

        await r2Client.send(new PutObjectCommand({
            Bucket: config.r2.bucket,
            Key: key,
            Body: imageBuffer,
            ContentType: 'image/png',
        }));

        const url = r2Url(key);
        return res.json({ success: true, filename: finalName, url });
    } catch (error: any) {
        console.error('Save logo overlay error:', error);
        return res.status(500).json({ error: error.message });
    }
});

export default router;
