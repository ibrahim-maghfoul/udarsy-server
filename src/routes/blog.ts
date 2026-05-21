import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import sharp from 'sharp';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { upload } from '../middleware/upload';
import { r2Client, r2Url, deleteFromR2 } from '../config/r2';
import { config } from '../config';
import { BlogPost } from '../models/BlogPost';
import { PutObjectCommand } from '@aws-sdk/client-s3';

const router = Router();

// ── Seed (must be before /:id routes) ─────────────────────────────────────────
router.post('/seed', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const posts: any[] = req.body.posts;
        if (!Array.isArray(posts)) return res.status(400).json({ error: 'posts array required' });

        let inserted = 0;
        let skipped = 0;
        for (const post of posts) {
            const exists = await BlogPost.findOne({ slug: post.slug });
            if (exists) { skipped++; continue; }
            await new BlogPost(post).save();
            inserted++;
        }
        return res.json({ inserted, skipped });
    } catch (err: any) {
        return res.status(500).json({ error: err.message });
    }
});

// ── List ───────────────────────────────────────────────────────────────────────
router.get('/', async (req: Request, res: Response) => {
    try {
        const showAll = req.query.all === '1';
        const filter = showAll ? {} : { published: true };
        const posts = await BlogPost.find(filter).sort({ date: -1, createdAt: -1 }).lean();
        return res.json(posts);
    } catch (err: any) {
        return res.status(500).json({ error: err.message });
    }
});

// ── Create ─────────────────────────────────────────────────────────────────────
router.post('/', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const post = await new BlogPost(req.body).save();
        return res.status(201).json(post);
    } catch (err: any) {
        return res.status(400).json({ error: err.message });
    }
});

// ── Update ─────────────────────────────────────────────────────────────────────
router.put('/:id', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const post = await BlogPost.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
        if (!post) return res.status(404).json({ error: 'Post not found' });
        return res.json(post);
    } catch (err: any) {
        return res.status(400).json({ error: err.message });
    }
});

// ── Delete ─────────────────────────────────────────────────────────────────────
router.delete('/:id', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
    try {
        const post = await BlogPost.findByIdAndDelete(req.params.id);
        if (post?.coverImage) await deleteFromR2(post.coverImage);
        return res.json({ success: true });
    } catch (err: any) {
        return res.status(500).json({ error: err.message });
    }
});

// ── Cover image upload → R2 ────────────────────────────────────────────────────
router.post('/:id/image', authMiddleware, adminMiddleware, upload.single('image'), async (req: Request, res: Response) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'image file required' });

        const optimized = await sharp(req.file.buffer)
            .resize(1200, 630, { fit: 'cover', withoutEnlargement: true })
            .webp({ quality: 82 })
            .toBuffer();

        const key = `uploads/blog/${req.params.id}/cover-${crypto.randomUUID()}.webp`;
        await r2Client.send(new PutObjectCommand({
            Bucket: config.r2.bucket,
            Key: key,
            Body: optimized,
            ContentType: 'image/webp',
        }));

        const imageUrl = r2Url(key);

        const post = await BlogPost.findByIdAndUpdate(
            req.params.id,
            { $set: { coverImage: imageUrl } },
            { new: true }
        );
        if (!post) return res.status(404).json({ error: 'Post not found' });

        return res.json({ url: imageUrl });
    } catch (err: any) {
        console.error('[blog] image upload error:', err);
        return res.status(500).json({ error: err.message });
    }
});

// ── Single post by slug or ID (must be last) ───────────────────────────────────
router.get('/:slug', async (req: Request, res: Response) => {
    try {
        const { slug } = req.params;
        const post = await BlogPost.findOne({ slug }).lean()
            ?? await BlogPost.findById(slug).lean();
        if (!post) return res.status(404).json({ error: 'Post not found' });
        return res.json(post);
    } catch (err: any) {
        return res.status(404).json({ error: 'Post not found' });
    }
});

export default router;
