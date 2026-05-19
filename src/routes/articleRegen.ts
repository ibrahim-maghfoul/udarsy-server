import { Router } from 'express';
import multer from 'multer';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { ArticleRegenController } from '../controllers/articleRegenController';

const router = Router();

// Multer: memory storage, images only, 10 MB limit (cover may be large)
const imgUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
        const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
        cb(null, allowed.includes(file.mimetype));
    },
});

// All routes require admin auth
router.use(authMiddleware, adminMiddleware);

// Status & logs
router.get('/status', ArticleRegenController.getStatus);
router.get('/logs', ArticleRegenController.getLogs);
router.delete('/logs', ArticleRegenController.clearLogs);

// Source articles from Python v2 scraper
router.get('/source-articles', ArticleRegenController.getSourceArticles);
router.get('/source-articles/:slug', ArticleRegenController.getSourceArticle);

// Rewrite operations
router.post('/rewrite/:slug', ArticleRegenController.rewriteArticle);
router.post('/rewrite-all', ArticleRegenController.rewriteAll);

// Rewritten article management
router.get('/rewritten', ArticleRegenController.listRewritten);
router.get('/rewritten/:slug', ArticleRegenController.getRewritten);
router.put('/rewritten/:slug', ArticleRegenController.updateRewritten);
router.delete('/rewritten/:slug', ArticleRegenController.deleteRewritten);

// Publish to MongoDB
router.post('/publish/:slug', ArticleRegenController.publishArticle);

// Image uploads → Cloudflare R2
router.post('/cover/:slug', imgUpload.single('image'), ArticleRegenController.uploadCoverImage);
router.post('/image/:slug/:index', imgUpload.single('image'), ArticleRegenController.uploadImage);

export default router;
