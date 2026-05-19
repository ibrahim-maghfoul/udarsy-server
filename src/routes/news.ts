import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import sharp from 'sharp';
import { NewsController } from '../controllers/newsController';
import { authMiddleware, adminMiddleware, optionalAuth } from '../middleware/auth';
import { upload } from '../middleware/upload';
import { r2Client, r2Url } from '../config/r2';
import { config } from '../config';
import { News } from '../models/News';
import { PutObjectCommand } from '@aws-sdk/client-s3';

const router = Router();

// --- Special admin-only routes ---
router.get('/latest-id', NewsController.getLatestId);
router.post('/bulk-upsert', authMiddleware, adminMiddleware, NewsController.bulkUpsert);
router.delete('/all', authMiddleware, adminMiddleware, NewsController.deleteAllNews);

// --- Image proxy (bypasses hotlink protection on scraped edu sites) ---
// Must be registered before /:id or Express will match "proxy-image" as an article ID.
router.get('/proxy-image', async (req: Request, res: Response) => {
    const url = req.query.url as string;
    if (!url) return res.status(400).json({ error: 'url is required' });
    try {
        const parsed = new URL(url);
        const upstream = await fetch(url, {
            headers: {
                Referer: `${parsed.origin}/`,
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                Accept: 'image/webp,image/apng,image/*,*/*;q=0.8',
            },
        });
        if (!upstream.ok) return res.status(upstream.status).end();
        const ct = upstream.headers.get('content-type') || 'image/jpeg';
        const buf = Buffer.from(await upstream.arrayBuffer());
        res.set('Content-Type', ct);
        res.set('Cache-Control', 'public, max-age=86400');
        res.set('Access-Control-Allow-Origin', '*');
        return res.send(buf);
    } catch (err: any) {
        return res.status(502).json({ error: err.message });
    }
});

// --- Standard CRUD ---
router.get('/', NewsController.getAllNews);
router.post('/', authMiddleware, adminMiddleware, NewsController.createNews);
router.put('/:id', authMiddleware, adminMiddleware, NewsController.updateNews);
router.delete('/:id', authMiddleware, adminMiddleware, NewsController.deleteNews);

// --- View count & rating ---
router.post('/:id/view', NewsController.trackView);
router.post('/:id/rate', authMiddleware, NewsController.rateNews);

// --- Detail with optional auth for user-specific rating ---
router.get('/:id', optionalAuth, NewsController.getNewsById);

// --- Q&A ---
router.get('/:id/questions', NewsController.getQuestions);
router.post('/:id/questions', authMiddleware, NewsController.askQuestion);
router.patch('/questions/:id/answer', authMiddleware, adminMiddleware, NewsController.answerQuestion);

// --- Upload cover image → R2, update article ---
router.post('/:id/image', authMiddleware, adminMiddleware, upload.single('image'), async (req: Request, res: Response) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'image file required' });
        const articleId = req.params.id;

        const optimized = await sharp(req.file.buffer)
            .resize(1200, 630, { fit: 'cover', withoutEnlargement: true })
            .webp({ quality: 82 })
            .toBuffer();

        const key = `uploads/news/${articleId}/cover-${crypto.randomUUID()}.webp`;
        await r2Client.send(new PutObjectCommand({
            Bucket: config.r2.bucket,
            Key: key,
            Body: optimized,
            ContentType: 'image/webp',
        }));

        const imageUrl = r2Url(key);
        await News.findByIdAndUpdate(articleId, { $set: { imageUrl } });

        return res.json({ url: imageUrl });
    } catch (err: any) {
        console.error('News image upload error:', err);
        return res.status(500).json({ error: err.message });
    }
});

export default router;
