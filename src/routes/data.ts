import { Router, Request, Response, NextFunction } from 'express';
import { DataController } from '../controllers/dataController';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { resourceUpload } from '../middleware/upload';

const router = Router();

// Cache-Control for semi-static curriculum data — only attached to successful (2xx)
// responses. Without the status check, 4xx/5xx errors get cached too and browsers serve
// stale failures back even after the backend recovers.
const curriculumCache = (_req: Request, res: Response, next: NextFunction) => {
    const originalEnd = res.end.bind(res);
    (res as any).end = function (...args: any[]) {
        if (res.statusCode >= 200 && res.statusCode < 300) {
            res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
        } else {
            res.set('Cache-Control', 'no-store');
        }
        return originalEnd(...args);
    };
    next();
};

// --- Public read endpoints ---
router.get('/schools', curriculumCache, DataController.getSchools);
router.get('/levels/all', curriculumCache, DataController.getAllLevelsForSitemap);
router.get('/levels/:schoolId', curriculumCache, DataController.getLevels);
router.get('/guidances/all', curriculumCache, DataController.getAllGuidancesForSitemap);
router.get('/guidances/:levelId', curriculumCache, DataController.getGuidances);
router.get('/subjects/all', curriculumCache, DataController.getAllSubjectsForSitemap);
router.get('/subjects/:guidanceId', curriculumCache, DataController.getSubjects);
router.get('/subject/by-slug/:slug', curriculumCache, DataController.getSubjectBySlug);
router.get('/subject/:id', curriculumCache, DataController.getSubjectById);
router.get('/guidance/by-slug/:slug', curriculumCache, DataController.getGuidanceBySlug);
router.get('/guidance/:id', curriculumCache, DataController.getGuidanceById);
// path-resolve is intentionally uncached. Browsers were poisoning their HTTP cache with
// stale 404s from earlier failed lookups (e.g. before the endpoint existed), then serving
// those 404s back even after the backend was fixed.
router.get('/path-resolve', DataController.resolveCurriculumPath);
router.get('/lessons/all', curriculumCache, DataController.getAllLessonsForSitemap);
router.get('/lessons/:subjectId', curriculumCache, DataController.getLessons);
router.get('/lesson/by-slug/:slug', curriculumCache, DataController.getLessonBySlug);
router.get('/lesson/:lessonId', DataController.getLessonById);
router.get('/school-services', curriculumCache, DataController.getSchoolServices);
router.get('/guidance-stats/global', DataController.getGlobalStats);
router.get('/guidance-stats/:guidanceId', DataController.getGuidanceStats);
router.get('/guidance-resources/:guidanceId', DataController.getGuidanceResourceCount);

// --- Protected: user resource contribution ---
router.post('/contribute', authMiddleware, resourceUpload.single('file'), DataController.contribute);

// --- Public/Protected: Contributions Hub ---
// These endpoints feed the CircleRing visualization and recent feed.
router.get('/contributions/summary', DataController.getContributionsSummary);
router.get('/contributions/recent', DataController.getRecentContributions);

// --- Admin: Contributions CRUD ---
router.get('/contributions', authMiddleware, adminMiddleware, DataController.getAllContributions);
router.patch('/contributions/:id/status', authMiddleware, adminMiddleware, DataController.updateContributionStatus);
router.delete('/contributions/:id', authMiddleware, adminMiddleware, DataController.deleteContribution);

// --- Admin-only: write/update/delete endpoints ---
router.post('/schools', authMiddleware, adminMiddleware, DataController.createSchool);
router.post('/levels', authMiddleware, adminMiddleware, DataController.createLevel);
router.post('/guidances', authMiddleware, adminMiddleware, DataController.createGuidance);
router.post('/subjects', authMiddleware, adminMiddleware, DataController.createSubject);
router.post('/lessons', authMiddleware, adminMiddleware, DataController.createLesson);
router.post('/school-services', authMiddleware, adminMiddleware, DataController.createSchoolService);
router.put('/school-services/:id', authMiddleware, adminMiddleware, DataController.updateSchoolService);
router.delete('/school-services/:id', authMiddleware, adminMiddleware, DataController.deleteSchoolService);

router.put('/schools/:id', authMiddleware, adminMiddleware, DataController.updateSchool);
router.put('/levels/:id', authMiddleware, adminMiddleware, DataController.updateLevel);
router.put('/guidances/:id', authMiddleware, adminMiddleware, DataController.updateGuidance);
router.put('/subjects/:id', authMiddleware, adminMiddleware, DataController.updateSubject);
router.put('/lessons/:id', authMiddleware, adminMiddleware, DataController.updateLesson);

router.delete('/schools/:id', authMiddleware, adminMiddleware, DataController.deleteSchool);
router.delete('/levels/:id', authMiddleware, adminMiddleware, DataController.deleteLevel);
router.delete('/guidances/:id', authMiddleware, adminMiddleware, DataController.deleteGuidance);
router.delete('/subjects/:id', authMiddleware, adminMiddleware, DataController.deleteSubject);
router.delete('/lessons/:id', authMiddleware, adminMiddleware, DataController.deleteLesson);

// Guidance Stats (admin-only for write, public for read)
router.post('/guidance-stats', authMiddleware, adminMiddleware, DataController.upsertGuidanceStats);
router.post('/stats/recalculate', authMiddleware, adminMiddleware, DataController.recalculateAllStats);

export default router;
