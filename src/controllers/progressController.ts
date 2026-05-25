// @ts-nocheck
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { User } from '../models/User';
import { Lesson } from '../models/Lesson';
import { Subject } from '../models/Subject';
import { Guidance } from '../models/Guidance';
import { Level } from '../models/Level';
import { School } from '../models/School';

/**
 * Progress tracking — single source of truth.
 *
 * Model: a user has progress.lessons[], one entry per lesson they have touched.
 * Each entry is keyed by the lesson's canonical _id and carries the resolved
 * subjectId + guidanceId so progress is always tied to the user's curriculum path.
 * Completion is the set of resource ids (completedResources) the user finished.
 *
 * All percentages are derived on read from live curriculum totals, never from
 * stale stored counters — so counts stay correct even when a lesson's resources change.
 */

const DEFAULT_PROGRESS = {
    learningTime: 0,
    documentsOpened: 0,
    videosWatched: 0,
    timeSpentHistory: [],
    savedNews: [],
    lessons: [],
};

// Resolved lesson context cache: lessonId -> { subjectId, guidanceId, totalResources }
const lessonCtxCache = new Map<string, { subjectId: string; guidanceId: string; totalResources: number; expiresAt: number }>();
const LESSON_CTX_TTL = 10 * 60_000; // 10 minutes

function ensureProgress(user: any): void {
    if (!user.progress) user.progress = { ...DEFAULT_PROGRESS };
    if (!user.progress.lessons) user.progress.lessons = [];
    if (!user.progress.timeSpentHistory) user.progress.timeSpentHistory = [];
}

const DOC_TYPES = ['pdf', 'exercise', 'exam', 'resource', 'coursesPdf', 'exercices', 'exams', 'resourses'];
const todayStr = () => new Date().toISOString().split('T')[0];

/** Resolve a lesson's subjectId, guidanceId and total resource count (cached). */
async function resolveLessonContext(lessonId: string): Promise<{ subjectId: string; guidanceId: string; totalResources: number }> {
    const cached = lessonCtxCache.get(lessonId);
    if (cached && cached.expiresAt > Date.now()) {
        return { subjectId: cached.subjectId, guidanceId: cached.guidanceId, totalResources: cached.totalResources };
    }

    const empty = { subjectId: '', guidanceId: '', totalResources: 0 };
    try {
        const lesson = await Lesson.findById(lessonId, 'subjectId coursesPdf videos exercices exams resourses').lean();
        if (!lesson) return empty;

        const totalResources =
            (lesson.coursesPdf?.length || 0) +
            (lesson.videos?.length || 0) +
            (lesson.exercices?.length || 0) +
            (lesson.exams?.length || 0) +
            (lesson.resourses?.length || 0);

        const subjectId = String(lesson.subjectId || '');
        let guidanceId = '';
        if (subjectId) {
            const subject = await Subject.findById(subjectId, 'guidanceId').lean();
            guidanceId = String((subject as any)?.guidanceId || '');
        }

        const ctx = { subjectId, guidanceId, totalResources };
        lessonCtxCache.set(lessonId, { ...ctx, expiresAt: Date.now() + LESSON_CTX_TTL });
        return ctx;
    } catch {
        return empty;
    }
}

export class ProgressController {
    /** Find an existing lesson entry or create one with fully-resolved path context. */
    private static async getOrCreateLessonEntry(user: any, lessonId: string, hintSubjectId?: string) {
        let entry = user.progress.lessons.find((l: any) => l.lessonId === lessonId);
        const ctx = await resolveLessonContext(lessonId);

        if (!entry) {
            entry = {
                lessonId,
                subjectId: ctx.subjectId || hintSubjectId || '',
                guidanceId: ctx.guidanceId || '',
                isFavorite: false,
                lastAccessed: new Date(),
                totalTimeSpent: 0,
                completedResources: [],
                totalResourcesCount: ctx.totalResources,
            };
            user.progress.lessons.push(entry);
            return user.progress.lessons[user.progress.lessons.length - 1];
        }

        // Keep path context + resource count fresh on every touch (self-healing).
        if (ctx.subjectId) entry.subjectId = ctx.subjectId;
        else if (!entry.subjectId && hintSubjectId) entry.subjectId = hintSubjectId;
        if (ctx.guidanceId) entry.guidanceId = ctx.guidanceId;
        if (ctx.totalResources) entry.totalResourcesCount = ctx.totalResources;
        return entry;
    }

    /** Recompute total learning time (minutes) from per-lesson seconds. */
    private static recomputeLearningTime(user: any): void {
        const seconds = user.progress.lessons.reduce((sum: number, l: any) => sum + (l.totalTimeSpent || 0), 0);
        user.progress.learningTime = Math.round(seconds / 60);
    }

    /** Add minutes / files opened to today's history bucket (last 90 days kept). */
    private static addToday(user: any, minutes = 0, filesOpened = 0): void {
        if (minutes <= 0 && filesOpened <= 0) return;
        const today = todayStr();
        const idx = user.progress.timeSpentHistory.findIndex((h: any) => h.date === today);
        if (idx >= 0) {
            if (minutes) user.progress.timeSpentHistory[idx].minutes = (user.progress.timeSpentHistory[idx].minutes || 0) + minutes;
            if (filesOpened) user.progress.timeSpentHistory[idx].filesOpened = (user.progress.timeSpentHistory[idx].filesOpened || 0) + filesOpened;
        } else {
            user.progress.timeSpentHistory.push({ date: today, minutes, filesOpened });
        }
        if (user.progress.timeSpentHistory.length > 90) {
            user.progress.timeSpentHistory = user.progress.timeSpentHistory.slice(-90);
        }
    }

    private static maybeGrantPointsPremium(user: any): void {
        if ((user.points || 0) >= 1000 && user.subscription?.plan === 'free') {
            const now = new Date();
            const last = user.pointsPremiumGrantedAt;
            const grantedThisMonth = last && last.getFullYear() === now.getFullYear() && last.getMonth() === now.getMonth();
            if (!grantedThisMonth) {
                user.subscription = { plan: 'premium', billingCycle: 'none', expiresAt: new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000) };
                user.pointsPremiumGrantedAt = now;
            }
        }
    }

    // POST /progress/track-view — record that a resource was opened
    static async trackResourceView(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { lessonId, subjectId, resourceId, resourceType } = req.body;
            if (!lessonId) { res.status(400).json({ error: 'lessonId is required' }); return; }

            const user = await User.findById(req.userId).select('progress points subscription pointsPremiumGrantedAt');
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }
            ensureProgress(user);

            const entry = await ProgressController.getOrCreateLessonEntry(user, lessonId, subjectId);
            entry.lastAccessed = new Date();
            if (resourceId) {
                entry.lastResourceId = resourceId;
                entry.lastResourceType = resourceType || '';
            }

            if (resourceType === 'video') {
                user.progress.videosWatched = (user.progress.videosWatched || 0) + 1;
            } else if (DOC_TYPES.includes(resourceType)) {
                user.progress.documentsOpened = (user.progress.documentsOpened || 0) + 1;
                ProgressController.addToday(user, 0, 1);
            }

            user.points = (user.points || 0) + 2;
            ProgressController.maybeGrantPointsPremium(user);

            user.markModified('progress');
            await user.save();
            res.json({ success: true });
        } catch (error) {
            console.error('Track resource view error:', error);
            res.status(500).json({ error: 'Failed to track resource view' });
        }
    }

    // POST /progress/update-progress — accumulate time spent on a resource
    static async updateResourceProgress(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { lessonId, subjectId, resourceId, resourceType, additionalTimeSpent } = req.body;
            if (!lessonId) { res.status(400).json({ error: 'lessonId is required' }); return; }

            const seconds = Math.max(0, Math.floor(Number(additionalTimeSpent) || 0));

            const user = await User.findById(req.userId).select('progress');
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }
            ensureProgress(user);

            const entry = await ProgressController.getOrCreateLessonEntry(user, lessonId, subjectId);
            entry.totalTimeSpent = (entry.totalTimeSpent || 0) + seconds;
            entry.lastAccessed = new Date();
            if (resourceId) {
                entry.lastResourceId = resourceId;
                entry.lastResourceType = resourceType || entry.lastResourceType || '';
            }

            ProgressController.recomputeLearningTime(user);
            ProgressController.addToday(user, Math.round(seconds / 60), 0);

            user.markModified('progress');
            await user.save();
            res.json({ success: true });
        } catch (error) {
            console.error('Update resource progress error:', error);
            res.status(500).json({ error: 'Failed to update resource progress' });
        }
    }

    // POST /progress/mark-complete — toggle a resource's completion
    static async markResourceComplete(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { lessonId, subjectId, resourceId, resourceType, isCompleted } = req.body;
            if (!lessonId || !resourceId) { res.status(400).json({ error: 'lessonId and resourceId are required' }); return; }

            const user = await User.findById(req.userId).select('progress points subscription pointsPremiumGrantedAt');
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }
            ensureProgress(user);

            const entry = await ProgressController.getOrCreateLessonEntry(user, lessonId, subjectId);
            const already = entry.completedResources.includes(resourceId);

            if (isCompleted && !already) {
                entry.completedResources.push(resourceId);
                if (resourceType === 'video') user.progress.videosWatched = (user.progress.videosWatched || 0) + 1;
                user.points = (user.points || 0) + 10;
                ProgressController.maybeGrantPointsPremium(user);
            } else if (!isCompleted && already) {
                entry.completedResources = entry.completedResources.filter((id: string) => id !== resourceId);
                user.points = Math.max(0, (user.points || 0) - 10);
            }
            entry.lastAccessed = new Date();
            entry.lastResourceId = resourceId;
            entry.lastResourceType = resourceType || entry.lastResourceType || '';

            user.markModified('progress');
            await user.save();
            res.json({ success: true, completedResources: entry.completedResources });
        } catch (error) {
            console.error('Mark resource complete error:', error);
            res.status(500).json({ error: 'Failed to mark resource complete' });
        }
    }

    // POST /progress/toggle-favorite
    static async toggleLessonFavorite(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { lessonId, subjectId } = req.body;
            if (!lessonId) { res.status(400).json({ error: 'lessonId is required' }); return; }

            const user = await User.findById(req.userId).select('progress');
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }
            ensureProgress(user);

            const entry = await ProgressController.getOrCreateLessonEntry(user, lessonId, subjectId);
            entry.isFavorite = !entry.isFavorite;

            user.markModified('progress');
            await user.save();
            res.json({ isFavorite: entry.isFavorite });
        } catch (error) {
            console.error('Toggle lesson favorite error:', error);
            res.status(500).json({ error: 'Failed to toggle favorite' });
        }
    }

    // GET /progress/favorites — favorite lessons enriched with titles
    static async getFavoriteLessons(req: AuthRequest, res: Response): Promise<void> {
        try {
            const user = await User.findById(req.userId).select('progress.lessons').lean();
            const favorites = (user?.progress?.lessons ?? [])
                .filter((l: any) => l.isFavorite)
                .sort((a: any, b: any) => new Date(b.lastAccessed).getTime() - new Date(a.lastAccessed).getTime());
            if (favorites.length === 0) { res.json([]); return; }

            const lessonIds = favorites.map((f: any) => f.lessonId);
            const subjectIds = [...new Set(favorites.map((f: any) => f.subjectId).filter(Boolean))];
            const [lessons, subjects] = await Promise.all([
                Lesson.find({ _id: { $in: lessonIds } }, '_id title').lean(),
                Subject.find({ _id: { $in: subjectIds } }, '_id title').lean(),
            ]);
            const lessonMap = new Map(lessons.map((l: any) => [String(l._id), l.title]));
            const subjectMap = new Map(subjects.map((s: any) => [String(s._id), s.title]));

            res.json(favorites.map((f: any) => ({
                lessonId: f.lessonId,
                subjectId: f.subjectId,
                guidanceId: f.guidanceId,
                isFavorite: f.isFavorite,
                lastAccessed: f.lastAccessed,
                totalTimeSpent: f.totalTimeSpent,
                completedResources: f.completedResources,
                totalResourcesCount: f.totalResourcesCount,
                lessonTitle: lessonMap.get(f.lessonId) || 'Unknown Lesson',
                subjectTitle: subjectMap.get(f.subjectId) || 'Unknown Subject',
            })));
        } catch (error) {
            console.error('Get favorite lessons error:', error);
            res.status(500).json({ error: 'Failed to get favorite lessons' });
        }
    }

    // GET /progress/subject/:subjectId — completed / total for one subject (live totals)
    static async getSubjectProgress(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { subjectId } = req.params;

            const lessons = await Lesson.find({ subjectId }, 'coursesPdf videos exercices exams resourses').lean();
            let totalResources = 0;
            for (const l of lessons) {
                totalResources += (l.coursesPdf?.length || 0) + (l.videos?.length || 0) +
                    (l.exercices?.length || 0) + (l.exams?.length || 0) + (l.resourses?.length || 0);
            }

            const user = await User.findById(req.userId).select('progress.lessons').lean();
            let completedResources = 0;
            for (const lp of user?.progress?.lessons ?? []) {
                if (lp.subjectId === subjectId) completedResources += lp.completedResources.length;
            }

            const progressPercentage = totalResources > 0 ? Math.round((completedResources / totalResources) * 100) : 0;
            res.json({ completedResources, totalResources, progressPercentage, lessonCount: lessons.length });
        } catch (error) {
            console.error('Get subject progress error:', error);
            res.status(500).json({ error: 'Failed to get subject progress' });
        }
    }

    // GET /progress/lesson/:lessonId — one lesson's progress entry
    static async getLessonProgressById(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { lessonId } = req.params;
            const user = await User.findById(req.userId).select('progress.lessons').lean();
            const entry = (user?.progress?.lessons ?? []).find((l: any) => l.lessonId === lessonId);
            res.json(entry || null);
        } catch (error) {
            console.error('Get lesson progress by ID error:', error);
            res.status(500).json({ error: 'Failed to get lesson progress' });
        }
    }

    // POST /progress/track-session — add raw study minutes (heartbeat from the app)
    static async trackSessionTime(req: AuthRequest, res: Response): Promise<void> {
        try {
            const addedMinutes = Math.max(1, Math.round(Number(req.body.minutes) || 1));
            const user = await User.findById(req.userId).select('progress');
            if (!user) { res.status(404).json({ error: 'User not found' }); return; }
            ensureProgress(user);

            user.progress.learningTime = (user.progress.learningTime || 0) + addedMinutes;
            ProgressController.addToday(user, addedMinutes, 0);

            user.markModified('progress');
            await user.save();
            res.json({ success: true, learningTime: user.progress.learningTime });
        } catch (error) {
            console.error('Track session time error:', error);
            res.status(500).json({ error: 'Failed to track session time' });
        }
    }

    // POST /progress/reset — wipe this user's progress.
    // Body { selectedPath }   — set a new path while resetting (legacy behavior).
    // Body { clearPath: true } — also drop selectedPath + level so the user re-onboards.
    static async resetProgress(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { selectedPath, clearPath } = req.body;
            const setOps: any = {
                'progress.lessons': [],
                'progress.learningTime': 0,
                'progress.documentsOpened': 0,
                'progress.videosWatched': 0,
                'progress.timeSpentHistory': [],
            };
            const ops: any = { $set: setOps };
            if (clearPath) {
                ops.$unset = { selectedPath: '', level: '' };
            } else if (selectedPath) {
                setOps.selectedPath = selectedPath;
            }
            await User.findByIdAndUpdate(req.userId, ops);
            res.json({ success: true });
        } catch (error) {
            console.error('Reset progress error:', error);
            res.status(500).json({ error: 'Failed to reset progress' });
        }
    }

    // GET /progress/guidances — guidances the user has progress in, aggregated by stored guidanceId
    static async getGuidancesWithProgress(req: AuthRequest, res: Response): Promise<void> {
        try {
            const user = await User.findById(req.userId).select('progress.lessons').lean();
            const lessons = user?.progress?.lessons ?? [];
            if (lessons.length === 0) { res.json([]); return; }

            const stats = new Map<string, { entries: number; done: number }>();
            for (const l of lessons) {
                const gid = String(l.guidanceId || '');
                if (!gid) continue;
                const cur = stats.get(gid) || { entries: 0, done: 0 };
                cur.entries += 1;
                cur.done += l.completedResources?.length ?? 0;
                stats.set(gid, cur);
            }
            if (stats.size === 0) { res.json([]); return; }

            const guidanceIds = [...stats.keys()];
            const guidances = await Guidance.find({ _id: { $in: guidanceIds } }, '_id title levelId').lean();
            const levelIds = [...new Set(guidances.map((g: any) => String(g.levelId)))];
            const levels = await Level.find({ _id: { $in: levelIds } }, '_id title schoolId').lean();
            const schoolIds = [...new Set(levels.map((l: any) => String(l.schoolId)))];
            const schools = await School.find({ _id: { $in: schoolIds } }, '_id title').lean();
            const levelMap = new Map(levels.map((l: any) => [String(l._id), l]));
            const schoolMap = new Map(schools.map((s: any) => [String(s._id), s]));

            const result = guidances.map((g: any) => {
                const lvl: any = levelMap.get(String(g.levelId));
                const sch: any = lvl ? schoolMap.get(String(lvl.schoolId)) : null;
                const st = stats.get(String(g._id))!;
                return {
                    guidanceId: String(g._id),
                    guidanceTitle: g.title,
                    levelId: lvl ? String(lvl._id) : '',
                    levelTitle: lvl?.title || '',
                    schoolId: sch ? String(sch._id) : '',
                    schoolTitle: sch?.title || '',
                    entries: st.entries,
                    done: st.done,
                };
            }).sort((a, b) => b.done - a.done || b.entries - a.entries);

            res.json(result);
        } catch (error) {
            console.error('Get guidances with progress error:', error);
            res.status(500).json({ error: 'Failed to get guidances with progress' });
        }
    }
}
