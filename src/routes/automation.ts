import { Router, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { authMiddleware, adminMiddleware } from '../middleware/auth';

const router = Router();

// ─── Models (override via env if you have newer access) ─────────────────────────
// The "brain" + OCR auditor must be a VISION-capable chat model.
const BRAIN_MODEL = process.env.OPENAI_BRAIN_MODEL || 'gpt-4o';
// Image generation + edit (repair) models.
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2';
const EDIT_MODEL = process.env.OPENAI_EDIT_MODEL || 'gpt-image-1';

const OPENAI = 'https://api.openai.com/v1';

// Foreign watermark/credit text to strip from any recreated cover (both scripts).
const WATERMARK_RE = /tawjih\s*net|tawjihnet|telechargm|توجيه\s*نت|توجيهنت/i;

// ─── Platform → render size / crop map (from cover-formats house rules) ─────────
const PLATFORM_MAP: Record<string, { render: string; crop: string | null; label: string; orientation: string }> = {
    square:  { render: '1024x1024', crop: null,               label: 'Instagram / Facebook post (1:1)',  orientation: 'square' },
    story:   { render: '1024x1536', crop: null,               label: 'Story / WhatsApp status (9:16)',    orientation: 'portrait' },
    blog:    { render: '1536x1024', crop: '1365x1024 (4:3)',  label: 'News / blog cover (4:3)',           orientation: 'landscape' },
    wide:    { render: '1536x1024', crop: '1536x864 (16:9)',  label: '16:9 banner / website hero',        orientation: 'landscape' },
    fbcover: { render: '1536x1024', crop: '1536x806 (1.91:1)', label: 'Facebook cover banner',            orientation: 'landscape' },
};

const LANG_LABEL: Record<string, string> = {
    ar: 'Arabic (RTL, right-aligned)',
    fr: 'French',
    en: 'English',
};

// ─── Udarsy brand system, ported from udarsy-style.md ───────────────────────────
const UDARSY_BRAND = `You are the Udarsy poster/cover prompt compiler. Udarsy is an educational
platform for Moroccan students (BAC prep). You turn a brief — or a reference image to
recreate — into a single, reliable prompt for the gpt-image-2 image model, plus the exact
text that must render.

NON-NEGOTIABLE UDARSY BRAND RULES (apply verbatim):
- Primary, DOMINANT color is #3aaa6a. Green monochromatic palette only.
- Allowed greens ONLY: #3aaa6a (primary), #1e7a46 (dark green / CTAs / panels),
  #0f4428 (gradient ends / depth), #f0faf5 (near-white surfaces). Plus #ffffff for text.
  Never introduce any other hue (no orange/yellow/red/blue/brown).
- Composition: modern Swiss-inspired, dynamic asymmetrical, full-bleed (decor runs to the
  edges). NO frame, NO border, NO watermark.
- Signature decor: large cropped circles, abstract arcs, thin lines, decorative dots,
  futuristic UI elements, soft green gradients, subtle premium texture. Controlled negative
  space — clean, not cluttered. 3-6 floating elements max.
- Subject (when relevant): realistic Moroccan / North African student, photorealistic studio
  quality, casual clothes with green tones. Default placement: off-center to the LEFT.
- LOGO = EMPTY negative space. Reserve a clean empty zone (top-right by default). NEVER draw
  the word "Udarsy", any wordmark, placeholder, circle outline, or any text in that zone.
- Typography: bold, oversized, integrated naturally. Headline color white (#ffffff) on
  green/night backgrounds, or dark green (#1e7a46) on white/#f0faf5 backgrounds. CTAs use
  #1e7a46 text on a #f0faf5 badge.
- Background variants: GREEN = "Modern green background, dominant #3aaa6a, gradients to
  #0f4428, premium texture". WHITE = "Pure white / #f0faf5 background, premium texture,
  dominant-green accents, dark-green #1e7a46 text".

TEXT ACCURACY IS CRITICAL: list every string that must appear EXACTLY, once, with no extra
characters, no substitutions, no duplicate text. For Arabic, the text must be RTL,
right-aligned, with correctly connected cursive glyphs and NO Latin transliteration.`;

const RECREATE_RULES = `You are also given a REFERENCE IMAGE to recreate. KEEP its overall
layout, composition, subject placement/scale, and text positions/hierarchy. RE-BRAND
everything to Udarsy (override the reference's colors, fonts, decor with the Udarsy system
above). DROP from the reference: its original brand colors, logos, wordmarks, official
emblems/stamps, signature fonts, and ANY watermark. Never reproduce another brand's or a
government's marks.`;

// The structured skill-style prompt the brain must produce in "generationPrompt".
// Keep section headers verbatim; fill every [bracket]; omit SCRIPT DIRECTION if no Arabic.
const PROMPT_TEMPLATE = `POSTER MODE: GENERATE FROM SCRATCH

GOAL
[one sentence: a premium [LANGUAGE] poster/cover for the Udarsy learning app, Moroccan student, in the established Udarsy brand style — name the brief's theme]

OUTPUT CANVAS
- orientation: [ORIENTATION]
- target size: [TARGET_SIZE]
- intended medium: [MEDIUM]
- full-bleed: no frame, no border, no watermark

BACKGROUND
- [green variant: "Modern green background, DOMINANT #3aaa6a as the main color, monochrome green palette, elegant gradients from #3aaa6a to #0f4428, subtle premium texture"; white variant: "Pure white / #f0faf5 background, subtle premium texture, dominant-green #3aaa6a accents, dark-green #1e7a46 text"]
- #3aaa6a must clearly read as the main color of the whole image

COMPOSITION & DECOR
- modern Swiss-inspired, dynamic asymmetrical, full-bleed composition; premium graphic details extending to ALL edges
- layered decorative system (keep #3aaa6a dominant): large cropped circles and circular gradient shapes, abstract arcs, thin luminous lines, decorative dots, modern geometric forms, and futuristic UI elements
- modern UI-inspired decorative elements and soft circular gradients arranged AROUND the subject to create movement and depth
- soft green gradient glows, subtle lighting / glow accents, gentle premium grain texture for depth
- [theme-appropriate flourish only if it fits the brief: glowing AI light trails | digital energy flows | holographic data streams | connection nodes | dashboard graphics]
- 4-7 floating elements ([theme from the brief]): [specific cards/icons that fit the theme — e.g. PDF & course cards, revision flashcards, AI answer bubble, dashboard stats, progress bars, smart calendar, chat bubbles], softly integrated with depth, in #3aaa6a / #1e7a46 / #f0faf5 tones only
- controlled negative space — clean, breathable and premium, never cluttered

SUBJECT
- realistic Moroccan / North African student, photorealistic studio quality, casual clothes with green tones, [pose/action fitting the theme]
- placement: slightly off-center to the LEFT

LOGO ZONE (manual placement)
- leave the TOP-RIGHT CORNER (~18% x 18%) as clean EMPTY negative space for the logo to be added manually later
- render NO logo, NO "Udarsy" text, NO wordmark, NO placeholder, NO circle outline, NO icon in that corner — it must be genuinely empty

SCRIPT DIRECTION
- All Arabic text is RIGHT-TO-LEFT, right-aligned, correct reading order
- fully connected Arabic letterforms with proper ligatures — no isolated, broken, mirrored, or disconnected glyphs

LOCKED TEXT OBJECTS
Render all text EXACTLY as written. No extra characters. No substitutions. No duplicate text.

TEXT_OBJECT_1
- role: primary headline
- exact text: "[headline in TARGET LANGUAGE]"
- language/script: [LANGUAGE]
- region: [position, clear of the empty top-right logo corner]
- width occupancy: 70%
- font style: bold oversized modern display, integrated into composition
- color: [white #ffffff on green | dark green #1e7a46 on white]
- visual priority: largest
- alignment: [right for Arabic, else left]

TEXT_OBJECT_2
- role: subheadline
- exact text: "[subheadline in TARGET LANGUAGE]"
- language/script: [LANGUAGE]
- region: directly below the headline
- width occupancy: 60%
- font style: regular modern sans
- color: [white #ffffff ~90% | dark green #1e7a46]
- visual priority: medium
- alignment: [right for Arabic, else left]

TEXT_OBJECT_3
- role: CTA badge
- exact text: "[short CTA in TARGET LANGUAGE]"
- language/script: [LANGUAGE]
- region: lower area, inside a rounded pill badge
- font style: bold modern display
- color: dark green #1e7a46 text on a #f0faf5 / white badge, strong contrast
- visual priority: smallest
- alignment: center (inside badge)

STYLE
- colors: green monochromatic palette, DOMINANT #3aaa6a, dark green #1e7a46 for the CTA, gradient ends #0f4428, white accents — #3aaa6a stays dominant
- typography: bold oversized, white and dark green for contrast, integrated naturally into the composition
- aesthetic: premium Instagram / Facebook campaign, modern educational startup branding, Behance-quality Swiss-inspired design, highly detailed, elegant, visually balanced, sharp typography

FORBIDDEN ELEMENTS
- no extra text, no duplicate headline
- no broken or disconnected Arabic letters
- no logo, wordmark, or text in the reserved top-right corner
- no frame, no border, no watermark, no QR code
- no generic AI art, fantasy, or sci-fi scenes
- no green tones outside the #3aaa6a / #1e7a46 / #0f4428 / #f0faf5 set

SUCCESS CRITERIA
- each text string matches exactly, appears once [and is fully connected for Arabic]
- top-right corner is clean empty negative space (no logo/text)
- #3aaa6a is the dominant color; Swiss asymmetrical full-bleed look
- subject off-center left; headline > subheadline > CTA hierarchy preserved`;

const OUTPUT_CONTRACT_POSTER = `Return ONLY a JSON object (no markdown), with this shape:
{
  "generationPrompt": "<a single string containing the FULL structured prompt, built EXACTLY from the TEMPLATE below — keep every section header verbatim, fill every [bracket], and OMIT the entire SCRIPT DIRECTION section if no text is Arabic>",
  "background": "green" | "white",
  "lockedText": [ { "role": "headline|subheadline|cta", "text": "exact string", "color": "#ffffff|#1e7a46", "region": "...", "script": "ar|fr|en" } ],
  "ocrTargets": ["every exact string from the TEXT_OBJECTs, once each"],
  "notes": "risk warnings (e.g. dense Arabic likely to garble — recommend overlay)"
}

TEMPLATE for "generationPrompt" (reproduce this structure faithfully, headers verbatim):
${PROMPT_TEMPLATE}`;

// Recreate/cover template — preserves the reference's FULL text (every line), not just 3 titles.
const RECREATE_TEMPLATE = `COVER MODE: RECREATE FROM REFERENCE IMAGE

GOAL
[one sentence: recreate the attached reference as a Udarsy-branded [MEDIUM] — same layout, rebranded to Udarsy]

RECREATION RULE
- KEEP from the reference: the overall layout, composition, EVERY text block's position and hierarchy, and the subject placement/scale (if any)
- RE-BRAND to Udarsy: colors -> dominant #3aaa6a green palette; decor -> Swiss asymmetrical (cropped circles, arcs, thin lines, dots, UI elements); typography -> bold, white on green / dark green on white
- DROP from the reference: its original brand colors, logos, wordmarks, official emblems/stamps, signature fonts, and ANY watermark — never reproduce them

OUTPUT CANVAS
- orientation: [ORIENTATION]
- target size: [TARGET_SIZE]
- intended medium: [MEDIUM]
- full-bleed: no frame, no border, no watermark

BACKGROUND
- [green variant: "Modern green background, DOMINANT #3aaa6a, monochrome green palette, gradients from #3aaa6a to #0f4428, subtle premium texture"; white variant: "Pure white / #f0faf5 background, premium texture, dominant-green #3aaa6a accents, dark-green #1e7a46 text"]
- #3aaa6a must clearly read as the main color of the whole image

COMPOSITION & DECOR
- mirror the reference's structure — keep each block in the same position — restyled with Udarsy decor
- large cropped circles and circular gradient shapes, abstract arcs, thin luminous lines, decorative dots and futuristic UI elements; soft green glows and gentle premium texture
- recolor any reference panels/badges into #1e7a46 / #f0faf5 surfaces
- controlled negative space — clean and premium, not cluttered

SUBJECT
- [if the reference shows a person: realistic Moroccan / North African student, photorealistic studio quality, matched to the reference's framing and placement; if the reference has NO person: "none — object / document / announcement layout, no human figure"]

LOGO ZONE (manual placement)
- leave [the area matching the reference's logo/emblem spot, default TOP-RIGHT corner] as clean EMPTY negative space for the Udarsy logo to be added manually later
- render NO logo, NO "Udarsy" text, NO wordmark, NO emblem, NO stamp, NO placeholder there — it must be genuinely empty

TEXT SAFE FRAME
- Place ALL text inside a centered SQUARE (1:1) safe area in the middle of the canvas, even when the canvas is wider than 1:1. The left and right side margins outside that centered square hold ONLY background and decoration — never text. This keeps every line grouped and centered so it survives any crop.

SCRIPT DIRECTION
- All Arabic text is RIGHT-TO-LEFT, right-aligned, correct reading order
- fully connected Arabic letterforms with proper ligatures — no isolated, broken, mirrored, or disconnected glyphs

LOCKED TEXT OBJECTS
Transcribe EVERY visible text string in the reference image — every header line, title, sub-line, list item, date, number, footnote and caption. Do NOT summarize, drop, shorten or merge any line. Render each EXACTLY as written, once, in its matching position. Create as many TEXT_OBJECTs as the reference needs (TEXT_OBJECT_1 ... TEXT_OBJECT_N).

TEXT_OBJECT_1
- role: [its role in the reference, e.g. header line / main title / branch line / sub-line / date / footnote]
- exact text: "[the exact string from the reference]"
- language/script: [LANGUAGE]
- region: [the same position it occupies in the reference]
- font style: [bold / regular, matching its hierarchy]
- color: [white #ffffff on green | dark green #1e7a46 on white | #1e7a46 on a #f0faf5 badge]
- visual priority: [largest / medium / small, matching the reference]
- alignment: [right for Arabic, else left]
[... repeat TEXT_OBJECT_2, _3, ... for EVERY string in the reference — do not stop at three]

STYLE
- colors: green monochromatic palette, DOMINANT #3aaa6a, dark green #1e7a46 for panels/badges, gradient ends #0f4428, white accents
- typography: bold, white and dark green for contrast, integrated naturally and kept legible even for dense text
- aesthetic: premium, modern educational startup branding, Behance-quality Swiss-inspired design, sharp legible typography

FORBIDDEN ELEMENTS
- no reproduction of the reference's brand colors, logos, fonts, emblems, stamps or watermark
- never reproduce the "tawjihnet" / "توجيه نت" / "Telechargmenet" watermark or any website domain from the reference
- no summarizing, shortening or dropping any line of the reference text; no extra or duplicated text
- no broken or disconnected Arabic letters
- no logo, wordmark, emblem or text in the reserved empty zone
- no text in the left/right margins outside the centered 1:1 safe frame
- no green tones outside the #3aaa6a / #1e7a46 / #0f4428 / #f0faf5 set
- no frame, no border

SUCCESS CRITERIA
- EVERY string from the reference appears, exactly, once, in its matching position (nothing summarized or missing)
- all text sits inside the centered 1:1 safe frame; side margins hold only decoration
- composition clearly mirrors the reference structure; #3aaa6a dominant; Udarsy decor applied
- reserved logo zone is genuinely empty; no foreign brand marks survived`;

const OUTPUT_CONTRACT_RECREATE = `Return ONLY a JSON object (no markdown), with this shape:
{
  "generationPrompt": "<the FULL structured prompt built EXACTLY from the TEMPLATE below — keep section headers verbatim, fill every [bracket], create ONE TEXT_OBJECT for EVERY visible string in the reference image (never cap at three), and OMIT the SCRIPT DIRECTION section if no text is Arabic>",
  "background": "green" | "white",
  "lockedText": [ { "role": "...", "text": "exact string", "color": "...", "region": "...", "script": "ar|fr|en" } ],
  "ocrTargets": ["EVERY exact string from the reference image, once each — do not omit, shorten or merge any line"],
  "notes": "risk warnings (e.g. lots of dense Arabic — recommend the text-overlay path)"
}

TEMPLATE for "generationPrompt" (reproduce this structure faithfully, headers verbatim):
${RECREATE_TEMPLATE}`;

function getOpenAiKey(res: Response): string | null {
    const key = process.env.OPENAI_API_KEY;
    if (!key) {
        res.status(503).json({ error: 'OPENAI_API_KEY not set in backend .env' });
        return null;
    }
    return key;
}

// Strip markdown fences and parse JSON defensively.
function parseJsonLoose(raw: string): any {
    const cleaned = (raw || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    return JSON.parse(cleaned);
}

// Dedicated OCR pass — transcribe EVERY visible string from the reference image.
// Kept separate from prompt composition so the model doesn't skip lines.
async function extractAllText(imageDataUrl: string, openaiKey: string): Promise<string[]> {
    const prompt = `You are a precise OCR engine. Transcribe EVERY piece of text visible in this image,
exactly as written, keeping the original language and script (Arabic stays Arabic, do NOT translate).
Include EVERYTHING: header lines, titles, every list/branch item, sub-lines, dates, numbers,
footnotes, captions and fine print. Omit nothing, summarize nothing, merge nothing.
EXCLUDE foreign watermark/credit text — never output anything containing "tawjihnet",
"توجيه نت", "tawjih net", or "Telechargmenet", nor a website domain watermark.
Return ONLY JSON: { "strings": ["...", "..."] } — one array item per visible text line/segment,
in natural reading order (right-to-left for Arabic).`;

    try {
        const response = await fetch(`${OPENAI}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
            body: JSON.stringify({
                model: BRAIN_MODEL,
                messages: [{
                    role: 'user',
                    content: [
                        { type: 'text', text: prompt },
                        { type: 'image_url', image_url: { url: imageDataUrl, detail: 'high' } },
                    ],
                }],
                response_format: { type: 'json_object' },
                temperature: 0,
                max_tokens: 2000,
            }),
        });
        const data = await response.json() as any;
        if (!response.ok) return [];
        const parsed = parseJsonLoose(data.choices?.[0]?.message?.content);
        const arr = Array.isArray(parsed.strings) ? parsed.strings : [];
        return arr.map((s: any) => String(s).trim())
            .filter(Boolean)
            .filter((s: string) => !WATERMARK_RE.test(s)); // strip tawjihnet / Telechargmenet
    } catch {
        return [];
    }
}

// ─── POST /compile ──────────────────────────────────────────────────────────────
// Body: { mode: 'poster'|'recreate', idea, platform, background, language, keepText,
//         referenceImageBase64? }
// Returns the Udarsy prompt pack (generationPrompt + lockedText + ocrTargets + render size).
router.post('/compile', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const {
            mode = 'poster',
            idea = '',
            platform = 'square',
            background = 'green',
            language = 'ar',
            keepText = true,
            referenceImageBase64,
        } = req.body || {};

        if (mode === 'recreate' && !referenceImageBase64) {
            return res.status(400).json({ error: 'recreate mode requires referenceImageBase64' });
        }
        if (mode === 'poster' && !idea.trim()) {
            return res.status(400).json({ error: 'idea is required for poster mode' });
        }

        const openaiKey = getOpenAiKey(res);
        if (!openaiKey) return;

        const fmt = PLATFORM_MAP[platform] || PLATFORM_MAP.square;
        const langLabel = LANG_LABEL[language] || LANG_LABEL.ar;

        // Reference image data URL (recreate mode).
        const refUrl = (mode === 'recreate' && referenceImageBase64)
            ? (referenceImageBase64.startsWith('data:') ? referenceImageBase64 : `data:image/png;base64,${referenceImageBase64}`)
            : '';

        // For recreate + keepText, run a dedicated OCR pass FIRST so no line is missed.
        let extracted: string[] = [];
        if (mode === 'recreate' && keepText && refUrl) {
            extracted = await extractAllText(refUrl, openaiKey);
        }
        const extractedBlock = extracted.length
            ? `\n\nEXTRACTED REFERENCE TEXT — these are ALL ${extracted.length} text lines read from the reference. Create ONE TEXT_OBJECT per line using these EXACT strings, include EVERY one of them (none missing, none merged), and list every one in ocrTargets:\n${extracted.map((s, i) => `${i + 1}. "${s}"`).join('\n')}`
            : '';

        const systemParts = [UDARSY_BRAND];
        if (mode === 'recreate') {
            systemParts.push(RECREATE_RULES);
            systemParts.push(OUTPUT_CONTRACT_RECREATE);
        } else {
            systemParts.push(OUTPUT_CONTRACT_POSTER);
        }

        const canvasBlock = `Canvas values to put into the template:
- orientation: ${fmt.orientation}
- target size: ${fmt.render}${fmt.crop ? ` (render at ${fmt.render}, then crop to ${fmt.crop} on export)` : ''}
- intended medium: ${fmt.label}
- background variant: ${background}
- text language: ${langLabel}`;

        const userInstruction = mode === 'recreate'
            ? `Recreate the attached reference image as a Udarsy "${fmt.label}", filling the TEMPLATE.
${canvasBlock}
Mirror the reference image's overall layout, composition, subject placement, and text positions in the COMPOSITION & DECOR / SUBJECT / TEXT_OBJECT regions.
${keepText
    ? 'KEEP the reference text — transcribe EVERY visible line (header lines, titles, every list/branch item, sub-lines, dates, numbers, footnotes/captions) into its own TEXT_OBJECT, exactly as written, and mirror every one of them in ocrTargets. Do not stop at the main titles and do not summarize.'
    : `Replace the reference text with fresh Udarsy copy from this idea: "${idea}", but keep the SAME number and positions of text blocks as the reference.`}${extractedBlock}`
            : `Build a Udarsy "${fmt.label}" poster from this brief: "${idea}".
${canvasBlock}
Write an original headline, a supporting subheadline, and a short CTA in ${langLabel}; lock each as its own TEXT_OBJECT with the exact string, and mirror those strings in ocrTargets. Choose floating decor elements that fit the brief's theme.`;

        // Build the user message — include the reference image for recreate mode.
        const userContent: any[] = [{ type: 'text', text: userInstruction }];
        if (refUrl) {
            userContent.push({ type: 'image_url', image_url: { url: refUrl, detail: 'high' } });
        }

        const response = await fetch(`${OPENAI}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
            body: JSON.stringify({
                model: BRAIN_MODEL,
                messages: [
                    { role: 'system', content: systemParts.join('\n\n') },
                    { role: 'user', content: userContent },
                ],
                response_format: { type: 'json_object' },
                temperature: 0.6,
                max_tokens: 3800,
            }),
        });

        const data = await response.json() as any;
        if (!response.ok) {
            return res.status(500).json({ error: data.error?.message || `OpenAI HTTP ${response.status}` });
        }

        const raw = data.choices?.[0]?.message?.content;
        let pack: any;
        try { pack = parseJsonLoose(raw); }
        catch { return res.status(502).json({ error: 'Brain returned non-JSON', raw }); }

        // Attach the deterministic render size/crop so the client doesn't have to recompute.
        pack.renderSize = fmt.render;
        pack.cropTo = fmt.crop;
        pack.platformLabel = fmt.label;
        pack.background = pack.background || background;

        // The dedicated OCR pass is authoritative for completeness — trust it over
        // whatever the composer echoed back.
        if (extracted.length) {
            pack.ocrTargets = extracted;
            pack.extractedCount = extracted.length;
        }

        return res.json(pack);
    } catch (err: any) {
        console.error('automation/compile error:', err);
        return res.status(500).json({ error: err.message });
    }
});

// ─── POST /generate ───────────────────────────────────────────────────────────
// Body: { prompt, size?, n? }  → gpt-image-2 → base64 data URLs
router.post('/generate', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const { prompt, size = '1024x1024', n = 1, model } = req.body || {};
        if (!prompt) return res.status(400).json({ error: 'prompt is required' });

        const openaiKey = getOpenAiKey(res);
        if (!openaiKey) return;

        // Allow the client to choose the image model; fall back to the configured default.
        const ALLOWED_IMAGE_MODELS = ['gpt-image-1', 'gpt-image-2'];
        const useModel = ALLOWED_IMAGE_MODELS.includes(model) ? model : IMAGE_MODEL;

        const response = await fetch(`${OPENAI}/images/generations`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
            body: JSON.stringify({
                model: useModel,
                prompt,
                n: Math.min(parseInt(n) || 1, 4),
                size,
                quality: 'high',
                output_format: 'png',
            }),
        });

        const data = await response.json() as any;
        if (!response.ok) {
            return res.status(500).json({ error: data.error?.message || `OpenAI HTTP ${response.status}` });
        }

        const images = (data.data || [])
            .map((img: any) => img.b64_json ? `data:image/png;base64,${img.b64_json}` : img.url)
            .filter(Boolean);

        return res.json({ images });
    } catch (err: any) {
        console.error('automation/generate error:', err);
        return res.status(500).json({ error: err.message });
    }
});

// ─── POST /verify ─────────────────────────────────────────────────────────────
// Body: { imageBase64 | imageUrl, ocrTargets: string[] }
// GPT vision OCR-audits the render against the locked strings.
router.post('/verify', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const { imageBase64, imageUrl, ocrTargets = [] } = req.body || {};
        if (!imageBase64 && !imageUrl) return res.status(400).json({ error: 'imageBase64 or imageUrl is required' });
        if (!Array.isArray(ocrTargets) || ocrTargets.length === 0) {
            return res.status(400).json({ error: 'ocrTargets array is required' });
        }

        const openaiKey = getOpenAiKey(res);
        if (!openaiKey) return;

        const url = imageBase64
            ? (imageBase64.startsWith('data:') ? imageBase64 : `data:image/png;base64,${imageBase64}`)
            : imageUrl;

        const auditPrompt = `Transcribe EVERY piece of text visible in this image, exactly as
rendered, in reading order (for Arabic, right-to-left). Then compare against this list of
required strings and judge each one.

Required strings:
${ocrTargets.map((t: string, i: number) => `${i + 1}. "${t}"`).join('\n')}

A string PASSES only if it appears in the image spelled EXACTLY (same characters, same
order, correctly connected Arabic glyphs, no Latin substitution, no extra/duplicate words).
Return ONLY JSON:
{ "results": [ { "target": "<the required string>", "found": true|false, "rendered": "<what
actually appears, or empty>" } ], "allPass": true|false }`;

        const response = await fetch(`${OPENAI}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
            body: JSON.stringify({
                model: BRAIN_MODEL,
                messages: [{
                    role: 'user',
                    content: [
                        { type: 'text', text: auditPrompt },
                        { type: 'image_url', image_url: { url, detail: 'high' } },
                    ],
                }],
                response_format: { type: 'json_object' },
                temperature: 0,
                max_tokens: 1500,
            }),
        });

        const data = await response.json() as any;
        if (!response.ok) {
            return res.status(500).json({ error: data.error?.message || `OpenAI HTTP ${response.status}` });
        }

        let parsed: any;
        try { parsed = parseJsonLoose(data.choices?.[0]?.message?.content); }
        catch { return res.status(502).json({ error: 'Verifier returned non-JSON' }); }

        // Recompute allPass server-side so we never trust a stale flag.
        const results = parsed.results || [];
        const allPass = results.length > 0 && results.every((r: any) => r.found);

        return res.json({ results, allPass });
    } catch (err: any) {
        console.error('automation/verify error:', err);
        return res.status(500).json({ error: err.message });
    }
});

// ─── POST /repair ─────────────────────────────────────────────────────────────
// Body: { imageBase64, failedStrings: string[], size? }
// Full-image edit that preserves the design and fixes the failing text.
// (v1: no mask — gpt-image-1 images/edits with a strong preserve prompt.)
router.post('/repair', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const { imageBase64, failedStrings = [], size = '1024x1024' } = req.body || {};
        if (!imageBase64) return res.status(400).json({ error: 'imageBase64 is required' });
        if (!Array.isArray(failedStrings) || failedStrings.length === 0) {
            return res.status(400).json({ error: 'failedStrings array is required' });
        }

        const openaiKey = getOpenAiKey(res);
        if (!openaiKey) return;

        const match = (imageBase64 as string).match(/^data:([^;]+);base64,(.+)$/);
        const contentType = match ? match[1] : 'image/png';
        const b64 = match ? match[2] : imageBase64;
        const imgBuffer = Buffer.from(b64, 'base64');

        const repairPrompt = `Keep this image's green Udarsy background, gradients, decor, layout,
and the empty logo zone EXACTLY as they are. Only fix the text so these strings render
perfectly — exact characters, correctly connected Arabic cursive glyphs (RTL, right-aligned),
no Latin transliteration, no extra or duplicated words:
${failedStrings.map((s: string, i: number) => `${i + 1}. "${s}"`).join('\n')}
Do not add any new text, logo, or watermark.`;

        const formData = new FormData();
        formData.append('model', EDIT_MODEL);
        formData.append('prompt', repairPrompt);
        formData.append('n', '1');
        formData.append('size', size);
        formData.append('image', new Blob([imgBuffer], { type: contentType }), 'source.png');

        const response = await fetch(`${OPENAI}/images/edits`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${openaiKey}` },
            body: formData as any,
        });

        const data = await response.json() as any;
        if (!response.ok) {
            return res.status(500).json({ error: data.error?.message || `OpenAI HTTP ${response.status}` });
        }

        const img = (data.data || [])[0];
        const repaired = img?.b64_json ? `data:image/png;base64,${img.b64_json}` : img?.url;
        if (!repaired) return res.status(502).json({ error: 'No repaired image returned' });

        return res.json({ image: repaired });
    } catch (err: any) {
        console.error('automation/repair error:', err);
        return res.status(500).json({ error: err.message });
    }
});

// ─── POST /german-podcast/titles ──────────────────────────────────────────────
// Body: { level?: string, genre?: string, seriesPremise?: string }
// Generates a structured 50-episode CEFR curriculum roadmap (titles, ideas, grammar, vocab).
router.post('/german-podcast/titles', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const openaiKey = getOpenAiKey(res);
        if (!openaiKey) return;

        const { level = 'A1', genre = 'Comedy', seriesPremise = '', model = BRAIN_MODEL } = req.body || {};

        const systemPrompt = `You are an expert German curriculum designer and educational podcast showrunner.
Design a cohesive 50-episode German learning podcast series for CEFR level ${level} in the genre "${genre}".
For A1, Episode 1 must assume the learner knows ZERO German (first words, greetings, names) and Episode 50 must conclude the A1 level (daily life, past tense Perfekt basics, modal verbs, simple connectors, series finale).
Every episode must introduce ONE clear grammar focus and 5-7 themed vocabulary words, building gradually with recurring characters and continuity.
Return strict JSON: { "episodes": [ { "episodeNumber": 1, "title": "...", "idea": "...", "grammarFocus": "...", "vocabularyTheme": "..." }, ... ] } with exactly 50 items.`;

        const userPrompt = seriesPremise
            ? `Generate 50 episode titles and progression plan for German ${level} (${genre}). Series premise/notes: ${seriesPremise}`
            : `Generate 50 episode titles and progression plan for German ${level} (${genre}) starting from absolute zero in Episode 1 to the end of ${level} in Episode 50.`;

        const response = await fetch(`${OPENAI}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
            body: JSON.stringify({
                model: model || BRAIN_MODEL,
                temperature: 0.7,
                max_tokens: 6500,
                response_format: { type: 'json_object' },
                messages: [
                    { role: 'system', content: systemPrompt },
                    { role: 'user', content: userPrompt },
                ],
            }),
        });

        const data = await response.json() as any;
        if (!response.ok) {
            return res.status(500).json({ error: data.error?.message || `OpenAI HTTP ${response.status}` });
        }

        const raw = data.choices?.[0]?.message?.content;
        if (!raw) return res.status(502).json({ error: 'Empty response from AI' });

        const parsed = JSON.parse(raw);
        const episodes = Array.isArray(parsed.episodes) ? parsed.episodes : [];
        return res.json({ episodes });
    } catch (err: any) {
        console.error('automation/german-podcast/titles error:', err);
        return res.status(500).json({ error: err.message });
    }
});

// ─── POST /german-podcast/episode ─────────────────────────────────────────────
// Body: { prompt: string }
// Generates Section One (German Story) & Section Two (Arabic Teacher Explanation).
router.post('/german-podcast/episode', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const openaiKey = getOpenAiKey(res);
        if (!openaiKey) return;

        const { prompt, model = BRAIN_MODEL } = req.body || {};
        if (!prompt || typeof prompt !== 'string') {
            return res.status(400).json({ error: 'prompt is required' });
        }

        const response = await fetch(`${OPENAI}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openaiKey}` },
            body: JSON.stringify({
                model: model || BRAIN_MODEL,
                temperature: 0.78,
                max_tokens: 6000,
                messages: [
                    {
                        role: 'system',
                        content: 'You are an expert German podcast writer and Arabic teacher. Write a concise, punchy, funny German story (320-420 words) followed by a MUCH LONGER, fun, deeply detailed Arabic teacher explanation (650-900 words) in this exact order: (1) explain the story phrases one by one in order, (2) highlight the most important words from the dialogue with examples, (3) finish with the main grammar rule from the story and 3 quick review questions. Return only the two requested sections without extra meta commentary.',
                    },
                    { role: 'user', content: prompt },
                ],
            }),
        });

        const data = await response.json() as any;
        if (!response.ok) {
            return res.status(500).json({ error: data.error?.message || `OpenAI HTTP ${response.status}` });
        }

        const raw: string = data.choices?.[0]?.message?.content?.trim() || '';
        if (!raw) return res.status(502).json({ error: 'Empty response from AI' });

        const cleanSection = (text: string) =>
            text
                .replace(/^[#*\s_-]*(?:SECTION|PART)\s+(?:ONE|TWO|1|2)\b[^\n]*\n*/gim, '')
                .replace(/^---+\s*$/gm, '')
                .trim();

        const splitMatch = raw.match(/(?:^|\n)[#*\s_-]*(?:SECTION|PART)\s+(?:TWO|2)\b[^\n]*\n+/i);
        let sectionOne = raw;
        let sectionTwo = '';

        if (splitMatch && splitMatch.index !== undefined) {
            sectionOne = raw.slice(0, splitMatch.index);
            sectionTwo = raw.slice(splitMatch.index + splitMatch[0].length);
        } else {
            // Fallback: split at the first paragraph that begins with Arabic characters
            const arabicMatch = raw.match(/\n\s*([\u0600-\u06FF][\s\S]*)$/);
            if (arabicMatch && arabicMatch.index !== undefined) {
                sectionOne = raw.slice(0, arabicMatch.index);
                sectionTwo = arabicMatch[1];
            }
        }

        return res.json({
            raw,
            sectionOne: cleanSection(sectionOne),
            sectionTwo: cleanSection(sectionTwo),
        });
    } catch (err: any) {
        console.error('automation/german-podcast/episode error:', err);
        return res.status(500).json({ error: err.message });
    }
});

// ─── POST /german-podcast/save-local ──────────────────────────────────────────
// Body: { level, episodeNumber, title, content, allEpisodesContent }
// Saves individual episode .txt and the combined "all A ep stories.txt" locally on disk.
router.post('/german-podcast/save-local', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const {
            level = 'A1',
            episodeNumber,
            content = '',
            allEpisodesContent = '',
        } = req.body || {};

        const safeLevel = String(level).replace(/[^a-zA-Z0-9_-]/g, '') || 'A1';
        const epNum = Number(episodeNumber);
        if (!epNum || epNum < 1) {
            return res.status(400).json({ error: 'Valid episodeNumber is required' });
        }

        const folderPath = path.resolve(process.cwd(), '..', 'udarsy-data', 'german-podcasts', safeLevel);
        fs.mkdirSync(folderPath, { recursive: true });

        const epFileName = `ep-${String(epNum).padStart(2, '0')}.txt`;
        const episodeFilePath = path.join(folderPath, epFileName);
        fs.writeFileSync(episodeFilePath, String(content), 'utf8');

        const allStoriesFilePath = path.join(folderPath, 'all A ep stories.txt');
        if (allEpisodesContent) {
            fs.writeFileSync(allStoriesFilePath, String(allEpisodesContent), 'utf8');
        }

        return res.json({
            folderPath,
            episodeFilePath,
            allStoriesFilePath,
        });
    } catch (err: any) {
        console.error('automation/german-podcast/save-local error:', err);
        return res.status(500).json({ error: err.message });
    }
});

export default router;