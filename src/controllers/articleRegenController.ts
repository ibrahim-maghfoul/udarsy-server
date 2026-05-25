import { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import OpenAI from 'openai';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { r2Client, r2Url } from '../config/r2';
import { config } from '../config';
import { inferCategory } from '../utils/categoryInference';

// ─── Paths & R2 ──────────────────────────────────────────────────────────────

const DATA_DIR      = path.join(__dirname, '../../data');
const REWRITTEN_DIR = path.join(DATA_DIR, 'rewritten-articles');
const ERRORS_LOG    = path.join(DATA_DIR, 'regen-errors.log');

// v2 scraper output — configurable via env var
const RAW_ARTICLES_DIR = process.env.RAW_ARTICLES_DIR
    || path.join(__dirname, '..', '..', '..', 'udarsy-script', 'tawjihnet-v2', 'data', 'raw-articles');

const R2_BUCKET = config.r2.bucket;
const R2_FOLDER = 'uploads/article-images';   // folder inside R2 bucket

for (const dir of [DATA_DIR, REWRITTEN_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
}

const LOGO_PATH = path.join(__dirname, '../assets/logo.png');

/** Composite the Udarsy logo at top-right (10% of image width, 30% opacity) onto `base`. */
async function stampLogo(base: sharp.Sharp, width: number): Promise<Buffer> {
    const logoSize = Math.max(Math.round(width * 0.10), 20);
    const padding  = Math.round(logoSize * 0.15);

    const { data, info } = await sharp(LOGO_PATH)
        .resize(logoSize, logoSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

    // Reduce alpha to 30%
    for (let i = 3; i < data.length; i += 4) {
        data[i] = Math.round(data[i] * 0.3);
    }

    const logoBuffer = await sharp(Buffer.from(data), {
        raw: { width: info.width, height: info.height, channels: 4 },
    }).png().toBuffer();

    return base
        .composite([{ input: logoBuffer, top: padding, left: width - logoSize - padding }])
        .webp({ quality: 84 })
        .toBuffer();
}

/** Optimise to WebP, stamp logo watermark, and upload to R2. Returns the public CDN URL with cache-buster. */
async function uploadImageToR2(buffer: Buffer, key: string): Promise<string> {
    const base = sharp(buffer);
    const { width = 800 } = await base.metadata();
    const webp = await stampLogo(base, width);

    await r2Client.send(new PutObjectCommand({
        Bucket:       R2_BUCKET,
        Key:          key,
        Body:         webp,
        ContentType:  'image/webp',
        CacheControl: 'public, max-age=31536000',
    }));
    // Append timestamp so CDN treats each re-upload as a distinct URL
    return `${r2Url(key)}?v=${Date.now()}`;
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface RawImage {
    originalSrc: string;
    alt:         string;
    position:    string;  // e.g. "after_block_3"
}

interface RawLink {
    text: string;
    href: string;
}

interface RawArticle {
    sourceUrl:     string;
    category:      string;
    originalTitle: string;
    rawHtml:       string;
    cleanText:     string;
    links:         RawLink[];
    images:        RawImage[];
    fetchedAt:     string;
}

interface RewrittenArticle {
    sourceSlug:         string;
    sourceUrl:          string;
    category:           string;
    title:              string;
    slug:               string;
    excerpt:            string;
    contentHtml:        string;
    metaTitle:          string;
    metaDescription:    string;
    links:              Array<{ text: string; href: string }>;
    imagePlaceholders:  Array<{ index: number; suggestedAlt: string; position: string }>;
    coverImageUrl?:     string;              // R2 URL — hero/cover image
    uploadedImages:     Record<string, string>; // R2 URLs keyed by placeholder index
    rewrittenAt:        string;
    status:             'rewritten' | 'published';
    publishedId?:       string;
}

// ─── Batch state ──────────────────────────────────────────────────────────────

let batchState = {
    isRunning: false,
    processed: 0,
    total:     0,
    errors:    0,
    current:   '',
    startedAt: '',
};

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ─── Helpers ──────────────────────────────────────────────────────────────────

function logError(msg: string): void {
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    fs.appendFileSync(ERRORS_LOG, line, 'utf8');
    console.error(msg);
}

function readJson<T>(filePath: string): T | null {
    try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
    catch { return null; }
}

function listJsonFiles(dir: string): string[] {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => f.endsWith('.json'));
}

function delay(ms: number): Promise<void> {
    return new Promise(r => setTimeout(r, ms));
}

function detectLanguage(text: string): 'ar' | 'fr' | 'mixed' {
    const ar = (text.match(/[؀-ۿ]/g) || []).length;
    const fr = (text.match(/[a-zA-Z]/g) || []).length;
    if (ar > fr * 2) return 'ar';
    if (fr > ar * 2) return 'fr';
    return 'mixed';
}

// ─── Raw article helpers ──────────────────────────────────────────────────────

function listRawSlugs(): string[] {
    return listJsonFiles(RAW_ARTICLES_DIR).map(f => f.replace('.json', ''));
}

function readRawArticle(slug: string): RawArticle | null {
    return readJson<RawArticle>(path.join(RAW_ARTICLES_DIR, `${slug}.json`));
}

function buildArticlePrompt(raw: RawArticle): string {
    const parts: string[] = [];

    parts.push(`Title: ${raw.originalTitle}`);
    parts.push(`Category: ${raw.category}`);
    parts.push(`Source URL: ${raw.sourceUrl}`);

    // Split into numbered blocks so the model can track completeness
    const blocks = raw.cleanText
        .split(/\n{2,}/)
        .map(s => s.trim())
        .filter(Boolean);

    parts.push(`\n--- ARTICLE CONTENT (${blocks.length} blocks — every block MUST appear in your rewrite) ---`);
    blocks.forEach((block, i) => {
        parts.push(`[BLOCK ${i + 1}/${blocks.length}]\n${block}`);
    });

    if (raw.images.length > 0) {
        parts.push('\n--- IMAGES (keep at same relative positions) ---');
        raw.images.forEach((img, i) => {
            parts.push(`  [IMG ${i}] position="${img.position}"  alt="${img.alt || 'image'}"`);
        });
    }

    if (raw.links.length > 0) {
        parts.push('\n--- OFFICIAL LINKS (preserve all) ---');
        raw.links.forEach(l => parts.push(`  - ${l.text}: ${l.href}`));
    }

    return parts.join('\n');
}

// ─── OpenAI rewriting ────────────────────────────────────────────────────────

const REWRITE_SYSTEM = `أنت محرر محتوى متخصص في إعادة كتابة مقالات الأخبار التعليمية لمنصة "أودارسي" (Udarsy)، المنصة التعليمية المغربية.

مهمتك إعادة كتابة المقال بأسلوب صحفي تعليمي مغربي احترافي.

قواعد صارمة — لا استثناءات:
1. لا تنسخ النص الأصلي — أعد صياغته بأسلوبك
2. احتفظ بجميع التواريخ والأرقام والمؤسسات والروابط الرسمية بدقة تامة
3. استبدل كل ذكر لـ "Tawjihnet" أو "طوجيه نت" أو "موقع توجيه نت" بـ "أودارسي"
4. اتبع ترتيب الأقسام الأصلي بدقة — نفس التسلسل، نفس العناوين الفرعية، نفس الترتيب
5. كل BLOCK في المصدر له فقرة أو قسم مقابل في المقال المعاد — لا تحذف أي BLOCK
6. حوّل الأقسام المعنونة (I, II, III أو عناوين الجداول) إلى <h2> أو <h3>
7. القوائم تبقى قوائم (<ul><li>...)، الجداول تبقى جداول (<table>...)
8. ضع علامات الصور <img-placeholder index="N"> في نفس المواضع النسبية المذكورة
9. contentHtml يكون HTML صحيح وكامل — لا تقطع النص في منتصفه
10. لا تضف معلومات غير موجودة في المصدر
11. قبل إغلاق JSON: تحقق أن عدد أقسام contentHtml يساوي عدد BLOCKs في المصدر

الرد JSON فقط — لا نص خارج JSON.`;

async function rewriteWithOpenAI(raw: RawArticle, slug: string): Promise<RewrittenArticle> {
    const articleText = buildArticlePrompt(raw);

    const imgInstructions = raw.images.length > 0
        ? `\nFor imagePlaceholders array, use EXACTLY these values:\n${raw.images.map((img, i) =>
            `  {index: ${i}, suggestedAlt: "${img.alt || 'image'}", position: "${img.position}"}`
        ).join('\n')}`
        : '';

    const blockCount = raw.cleanText.split(/\n{2,}/).filter(s => s.trim()).length;

    const userPrompt = `أعد كتابة هذا المقال التعليمي. المصدر يحتوي على ${blockCount} BLOCKs — يجب أن يغطي contentHtml كل BLOCKs بنفس الترتيب، لا تتجاوز أي منها:

${articleText}
${imgInstructions}

أعد JSON بالهيكل التالي بالضبط:
{
  "title": "عنوان المقال المعاد كتابته",
  "slug": "slug-latin-lowercase-hyphens",
  "excerpt": "مقتطف 150-200 حرف",
  "contentHtml": "<h2>...</h2><p>...</p>...",
  "metaTitle": "عنوان SEO 50-60 حرف",
  "metaDescription": "وصف SEO 150-160 حرف",
  "links": [{"text": "نص الرابط", "href": "https://..."}],
  "imagePlaceholders": [{"index": 0, "suggestedAlt": "...", "position": "after_block_3"}]
}

تذكير: contentHtml يجب أن يكون كاملاً وألا يُبتر في النهاية.`;

    const completion = await openai.chat.completions.create({
        model: 'gpt-4o',
        response_format: { type: 'json_object' },
        messages: [
            { role: 'system', content: REWRITE_SYSTEM },
            { role: 'user', content: userPrompt },
        ],
        temperature: 0.3,
        max_tokens: 8192,
    });

    const result = JSON.parse(completion.choices[0].message.content || '{}');

    const links = Array.isArray(result.links) && result.links.length > 0
        ? result.links
        : raw.links.map(l => ({ text: l.text, href: l.href }));

    return {
        sourceSlug:        slug,
        sourceUrl:         raw.sourceUrl,
        category:          raw.category,
        title:             result.title        || raw.originalTitle,
        slug:              result.slug         || slug,
        excerpt:           result.excerpt      || '',
        contentHtml:       result.contentHtml  || '',
        metaTitle:         result.metaTitle    || result.title || raw.originalTitle,
        metaDescription:   result.metaDescription || result.excerpt || '',
        links,
        imagePlaceholders: Array.isArray(result.imagePlaceholders) ? result.imagePlaceholders : [],
        uploadedImages:    {},
        rewrittenAt:       new Date().toISOString(),
        status:            'rewritten',
    };
}

// ─── Controller ───────────────────────────────────────────────────────────────

export class ArticleRegenController {

    // GET /status
    static getStatus(_req: Request, res: Response): void {
        const rawSlugs      = listRawSlugs();
        const sourceCount   = rawSlugs.length;
        const rewrittenFiles = listJsonFiles(REWRITTEN_DIR);
        const publishedCount = rewrittenFiles.filter(f => {
            const d = readJson<RewrittenArticle>(path.join(REWRITTEN_DIR, f));
            return d?.status === 'published';
        }).length;
        const hasErrors     = fs.existsSync(ERRORS_LOG) && fs.statSync(ERRORS_LOG).size > 0;
        const dataFileExists = sourceCount > 0;

        res.json({
            dataFileExists,
            dataFile:       RAW_ARTICLES_DIR,
            sourceCount,
            rewrittenCount: rewrittenFiles.length,
            publishedCount,
            pendingRewrite: Math.max(0, sourceCount - rewrittenFiles.length),
            hasErrors,
            batch: batchState,
        });
    }

    // GET /source-articles
    static getSourceArticles(_req: Request, res: Response): void {
        const slugs = listRawSlugs();
        if (slugs.length === 0) {
            res.status(404).json({
                error: 'No raw articles found. Run the Python v2 scraper first.',
                path: RAW_ARTICLES_DIR,
            });
            return;
        }

        const rewrittenSlugs = new Set(listJsonFiles(REWRITTEN_DIR).map(f => f.replace('.json', '')));
        const articles = slugs.map(slug => {
            const raw = readRawArticle(slug);
            return {
                slug,
                title:        raw?.originalTitle  || slug,
                category:     raw?.category       || '',
                sourceUrl:    raw?.sourceUrl       || '',
                imagesCount:  raw?.images?.length  || 0,
                linksCount:   raw?.links?.length   || 0,
                fetchedAt:    raw?.fetchedAt        || '',
                rewritten:    rewrittenSlugs.has(slug),
            };
        });

        res.json({ articles, total: articles.length });
    }

    // GET /source-articles/:slug
    static getSourceArticle(req: Request, res: Response): void {
        const raw = readRawArticle(req.params.slug);
        if (!raw) {
            res.status(404).json({ error: 'Article not found in raw-articles directory' });
            return;
        }
        res.json(raw);
    }

    // POST /rewrite/:slug
    static async rewriteArticle(req: Request, res: Response): Promise<void> {
        const { slug } = req.params;
        const { force = false } = req.body;

        const raw = readRawArticle(slug);
        if (!raw) {
            res.status(404).json({ error: 'Raw article not found. Run the Python scraper first.' });
            return;
        }

        const rewrittenPath = path.join(REWRITTEN_DIR, `${slug}.json`);
        if (!force && fs.existsSync(rewrittenPath)) {
            const existing = readJson<RewrittenArticle>(rewrittenPath);
            if (existing?.status === 'published') {
                res.status(409).json({ error: 'Already published. Pass force=true to re-rewrite.' });
                return;
            }
        }

        try {
            const rewritten = await rewriteWithOpenAI(raw, slug);
            if (fs.existsSync(rewrittenPath)) {
                const prev = readJson<RewrittenArticle>(rewrittenPath);
                if (prev?.uploadedImages) rewritten.uploadedImages = prev.uploadedImages;
            }
            fs.writeFileSync(rewrittenPath, JSON.stringify(rewritten, null, 2), 'utf8');
            res.json({ message: 'Rewritten successfully', slug, title: rewritten.title });
        } catch (err: any) {
            logError(`REWRITE [${slug}]: ${err.message}`);
            res.status(500).json({ error: 'Rewrite failed', details: err.message });
        }
    }

    // POST /rewrite-all
    static async rewriteAll(req: Request, res: Response): Promise<void> {
        if (batchState.isRunning) {
            res.status(409).json({ error: 'Batch already running' });
            return;
        }

        const { force = false, limit } = req.body;
        const slugs = listRawSlugs();

        if (slugs.length === 0) {
            res.status(404).json({ error: 'No raw articles found. Run the Python scraper first.' });
            return;
        }

        let pending = slugs.filter(slug => {
            const rPath = path.join(REWRITTEN_DIR, `${slug}.json`);
            if (!fs.existsSync(rPath)) return true;
            if (!force) return false;
            const d = readJson<RewrittenArticle>(rPath);
            return d?.status !== 'published';
        });

        if (limit && Number.isInteger(limit) && limit > 0) {
            pending = pending.slice(0, limit);
        }

        if (pending.length === 0) {
            res.json({ message: 'Nothing to rewrite', total: 0 });
            return;
        }

        batchState = {
            isRunning: true, processed: 0, total: pending.length,
            errors: 0, current: '', startedAt: new Date().toISOString(),
        };

        res.json({ message: `Batch started for ${pending.length} articles`, total: pending.length });

        (async () => {
            for (const slug of pending) {
                batchState.current = slug;
                const rPath = path.join(REWRITTEN_DIR, `${slug}.json`);
                try {
                    const raw = readRawArticle(slug);
                    if (!raw) throw new Error(`Raw article file missing: ${slug}`);
                    const rewritten = await rewriteWithOpenAI(raw, slug);
                    if (fs.existsSync(rPath)) {
                        const prev = readJson<RewrittenArticle>(rPath);
                        if (prev?.uploadedImages) rewritten.uploadedImages = prev.uploadedImages;
                    }
                    fs.writeFileSync(rPath, JSON.stringify(rewritten, null, 2), 'utf8');
                } catch (err: any) {
                    logError(`BATCH REWRITE [${slug}]: ${err.message}`);
                    batchState.errors++;
                }
                batchState.processed++;
                await delay(2500);
            }
            batchState.isRunning = false;
            batchState.current = '';
        })();
    }

    // GET /rewritten
    static listRewritten(_req: Request, res: Response): void {
        const files = listJsonFiles(REWRITTEN_DIR);
        const articles = files.map(f => {
            const slug = f.replace('.json', '');
            const d = readJson<RewrittenArticle>(path.join(REWRITTEN_DIR, f));
            return {
                slug,
                title:            d?.title              || slug,
                category:         d?.category           || '',
                excerpt:          d?.excerpt?.substring(0, 120) || '',
                status:           d?.status             || 'rewritten',
                publishedId:      d?.publishedId,
                rewrittenAt:      d?.rewrittenAt        || '',
                placeholderCount: d?.imagePlaceholders?.length || 0,
                uploadedCount:    Object.keys(d?.uploadedImages || {}).length,
            };
        });
        res.json({ articles, total: articles.length });
    }

    // GET /rewritten/:slug
    static getRewritten(req: Request, res: Response): void {
        const filePath = path.join(REWRITTEN_DIR, `${req.params.slug}.json`);
        if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'Not found' }); return; }
        res.json(readJson<RewrittenArticle>(filePath));
    }

    // PUT /rewritten/:slug
    static updateRewritten(req: Request, res: Response): void {
        const filePath = path.join(REWRITTEN_DIR, `${req.params.slug}.json`);
        if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'Not found' }); return; }
        const existing = readJson<RewrittenArticle>(filePath);
        if (!existing) { res.status(500).json({ error: 'Read failed' }); return; }
        const { status: _s, publishedId: _p, ...updates } = req.body;
        fs.writeFileSync(filePath, JSON.stringify({ ...existing, ...updates }, null, 2), 'utf8');
        res.json({ message: 'Updated', slug: req.params.slug });
    }

    // DELETE /rewritten/:slug
    static deleteRewritten(req: Request, res: Response): void {
        const filePath = path.join(REWRITTEN_DIR, `${req.params.slug}.json`);
        if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'Not found' }); return; }
        fs.unlinkSync(filePath);
        res.json({ message: 'Deleted' });
    }

    // POST /publish/:slug — push to MongoDB News (creates or updates if already published)
    static async publishArticle(req: Request, res: Response): Promise<void> {
        const { slug } = req.params;
        const filePath = path.join(REWRITTEN_DIR, `${slug}.json`);
        if (!fs.existsSync(filePath)) { res.status(404).json({ error: 'Not found' }); return; }

        const article = readJson<RewrittenArticle>(filePath);
        if (!article) { res.status(500).json({ error: 'Read failed' }); return; }

        try {
            const { News } = await import('../models/News');
            const firstImage = article.coverImageUrl || Object.values(article.uploadedImages)[0] || '';

            // Replace <img-placeholder index="N"> with uploaded R2 image URLs
            let finalHtml = article.contentHtml;
            for (const [idx, url] of Object.entries(article.uploadedImages)) {
                finalHtml = finalHtml.replace(
                    new RegExp(`<img-placeholder[^>]*index=["']?${idx}["']?[^>]*>`, 'gi'),
                    `<img src="${url}" alt="" style="max-width:100%;height:auto;border-radius:12px;" />`
                );
            }
            finalHtml = finalHtml.replace(/<img-placeholder[^>]*>/gi, '');

            const payload = {
                title:       article.title,
                description: article.excerpt,
                content:     finalHtml,
                category:    inferCategory(article.slug, article.title, article.category),
                slug:        article.slug,
                source_url:  article.sourceUrl,
                language:    detectLanguage(article.contentHtml),
                links:       article.links.map(l => ({ label: l.text, url: l.href, type: 'link' })),
                status:      'open',
                imageUrl:    firstImage,
            };

            let savedId: string;

            // If already published, update the existing MongoDB document
            if (article.publishedId) {
                const existing = await News.findById(article.publishedId);
                if (existing) {
                    await News.findByIdAndUpdate(article.publishedId, payload);
                    savedId = article.publishedId;
                } else {
                    // Fallback: document was deleted — create fresh
                    const allNews = await News.find({}, { _id: 1 }).lean();
                    const ids = allNews.map(n => parseInt(n._id as string)).filter(n => !isNaN(n));
                    savedId = String((ids.length > 0 ? Math.max(...ids) : 0) + 1);
                    await News.create({ _id: savedId, date: new Date(), ...payload });
                }
            } else {
                const allNews = await News.find({}, { _id: 1 }).lean();
                const ids = allNews.map(n => parseInt(n._id as string)).filter(n => !isNaN(n));
                savedId = String((ids.length > 0 ? Math.max(...ids) : 0) + 1);
                await News.create({ _id: savedId, date: new Date(), ...payload });
            }

            article.status      = 'published';
            article.publishedId = savedId;
            fs.writeFileSync(filePath, JSON.stringify(article, null, 2), 'utf8');
            res.json({ message: 'Published to News', id: savedId, slug });
        } catch (err: any) {
            logError(`PUBLISH [${slug}]: ${err.message}`);
            res.status(500).json({ error: 'Publish failed', details: err.message });
        }
    }

    // POST /image/:slug/:index — upload body image → R2
    static async uploadImage(req: Request, res: Response): Promise<void> {
        const { slug, index } = req.params;
        const file = (req as any).file as Express.Multer.File | undefined;
        if (!file) { res.status(400).json({ error: 'No file uploaded' }); return; }

        const rewrittenPath = path.join(REWRITTEN_DIR, `${slug}.json`);
        if (!fs.existsSync(rewrittenPath)) { res.status(404).json({ error: 'Article not found' }); return; }

        const article = readJson<RewrittenArticle>(rewrittenPath);
        if (!article) { res.status(500).json({ error: 'Read failed' }); return; }

        try {
            const key = `${R2_FOLDER}/${slug}/image-${index}.webp`;
            const url = await uploadImageToR2(file.buffer, key);
            article.uploadedImages[String(index)] = url;
            fs.writeFileSync(rewrittenPath, JSON.stringify(article, null, 2), 'utf8');
            res.json({ message: 'Image uploaded', url });
        } catch (err: any) {
            logError(`IMAGE UPLOAD [${slug}/${index}]: ${err.message}`);
            res.status(500).json({ error: 'Upload failed', details: err.message });
        }
    }

    // POST /cover/:slug — upload hero/cover image → R2
    static async uploadCoverImage(req: Request, res: Response): Promise<void> {
        const { slug } = req.params;
        const file = (req as any).file as Express.Multer.File | undefined;
        if (!file) { res.status(400).json({ error: 'No file uploaded' }); return; }

        const rewrittenPath = path.join(REWRITTEN_DIR, `${slug}.json`);
        if (!fs.existsSync(rewrittenPath)) { res.status(404).json({ error: 'Article not found' }); return; }

        const article = readJson<RewrittenArticle>(rewrittenPath);
        if (!article) { res.status(500).json({ error: 'Read failed' }); return; }

        try {
            const key = `${R2_FOLDER}/${slug}/cover.webp`;
            const url = await uploadImageToR2(file.buffer, key);
            article.coverImageUrl = url;
            fs.writeFileSync(rewrittenPath, JSON.stringify(article, null, 2), 'utf8');
            res.json({ message: 'Cover uploaded', url });
        } catch (err: any) {
            logError(`COVER UPLOAD [${slug}]: ${err.message}`);
            res.status(500).json({ error: 'Upload failed', details: err.message });
        }
    }

    // GET /logs
    static getLogs(_req: Request, res: Response): void {
        if (!fs.existsSync(ERRORS_LOG)) { res.json({ logs: [], total: 0 }); return; }
        const content = fs.readFileSync(ERRORS_LOG, 'utf8');
        const logs    = content.split('\n').filter(Boolean).reverse();
        res.json({ logs: logs.slice(0, 500), total: logs.length });
    }

    // DELETE /logs
    static clearLogs(_req: Request, res: Response): void {
        if (fs.existsSync(ERRORS_LOG)) fs.writeFileSync(ERRORS_LOG, '', 'utf8');
        res.json({ message: 'Logs cleared' });
    }
}
