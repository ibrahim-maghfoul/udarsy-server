import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { School } from '../models/School';
import { Level } from '../models/Level';
import { Guidance } from '../models/Guidance';
import { Subject } from '../models/Subject';
import { Lesson } from '../models/Lesson';
import { Contribution } from '../models/Contribution';
import { Report } from '../models/Report';
import { SchoolService } from '../models/SchoolService';
import { User } from '../models/User';
import { News } from '../models/News';
import { Feedback } from '../models/Feedback';
import { cache } from '../utils/cache';
import { r2Url } from '../config/r2';


function generateSlug(title: string): string {
    const stripNonSlug = new RegExp('[^a-z0-9\\u0600-\\u06FF-]', 'g');
    const nfd = title.toLowerCase().normalize('NFD');
    let stripped = '';
    for (const ch of nfd) {
        const cp = ch.codePointAt(0)!;
        if (cp >= 0x0300 && cp <= 0x036F) continue;
        stripped += ch;
    }
    return stripped
        .replace(/\s+/g, '-')
        .replace(stripNonSlug, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '') || 'subject';
}

// Invalidate every cache that depends on lesson contents (resources, titles, _id list).
// Called after any mutation that adds/removes/changes a lesson or its resources.
// Why: subject aggregates (lessonIds, totalResources), single-lesson slug cache, and the
// slug-index cache all derive from Lesson docs. Without this, the subject cards keep
// showing stale "10/12" counts and progress lookups miss newly-added lessons.
function invalidateLessonRelatedCaches(): void {
    cache.invalidatePrefix('curriculum:lessons');     // lessons-by-subject
    cache.invalidatePrefix('curriculum:subjects');    // subjects with aggregated lessonIds/totalResources
    cache.invalidatePrefix('lesson:slug');             // single lesson by slug
    cache.del('curriculum:lesson-slug-index');         // slug -> _id index
    cache.invalidatePrefix('guidance-resource-count'); // per-guidance totals
    cache.del('sitemap:lessons');
}

export class DataController {
    // Get all schools (cached — rarely changes)
    static async getSchools(_req: AuthRequest, res: Response): Promise<void> {
        try {
            const CACHE_KEY = 'curriculum:schools';
            const cached = cache.get<any[]>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            const schools = await School.find().sort({ title: 1 }).lean();
            cache.set(CACHE_KEY, schools);
            res.json(schools);
        } catch (error) {
            console.error('Get schools error:', error);
            res.status(500).json({ error: 'Failed to get schools' });
        }
    }

    // Get levels by school (cached)
    static async getLevels(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { schoolId } = req.params;
            if (!schoolId) { res.status(400).json({ error: 'Invalid school ID' }); return; }

            const CACHE_KEY = `curriculum:levels:${schoolId}`;
            const cached = cache.get<any[]>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            const levels = await Level.find({ schoolId }).sort({ title: 1 }).lean();
            cache.set(CACHE_KEY, levels);
            res.json(levels);
        } catch (error) {
            console.error('Get levels error:', error);
            res.status(500).json({ error: 'Failed to get levels' });
        }
    }

    // Get guidances by level (cached)
    static async getGuidances(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { levelId } = req.params;
            if (!levelId) { res.status(400).json({ error: 'Invalid level ID' }); return; }

            const CACHE_KEY = `curriculum:guidances:${levelId}`;
            const cached = cache.get<any[]>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            const guidances = await Guidance.find({ levelId }).sort({ title: 1 }).lean();
            cache.set(CACHE_KEY, guidances);
            res.json(guidances);
        } catch (error) {
            console.error('Get guidances error:', error);
            res.status(500).json({ error: 'Failed to get guidances' });
        }
    }

    // Get subjects by guidance (cached)
    static async getSubjects(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { guidanceId } = req.params;
            if (!guidanceId) { res.status(400).json({ error: 'Invalid guidance ID' }); return; }

            const CACHE_KEY = `curriculum:subjects:${guidanceId}`;
            const cached = cache.get<any[]>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            const raw = await Subject.aggregate([
                { $match: { guidanceId } },
                {
                    $lookup: {
                        from: 'lessons',
                        localField: '_id',
                        foreignField: 'subjectId',
                        as: '_lessons',
                    },
                },
                {
                    $addFields: {
                        lessonCount: { $size: '$_lessons' },
                        _lessonData: {
                            $map: { input: '$_lessons', as: 'l', in: { _id: '$$l._id', title: '$$l.title' } },
                        },
                        totalResources: {
                            $sum: {
                                $map: {
                                    input: '$_lessons',
                                    as: 'l',
                                    in: {
                                        $add: [
                                            { $size: { $ifNull: ['$$l.coursesPdf', []] } },
                                            { $size: { $ifNull: ['$$l.videos', []] } },
                                            { $size: { $ifNull: ['$$l.exercices', []] } },
                                            { $size: { $ifNull: ['$$l.exams', []] } },
                                            { $size: { $ifNull: ['$$l.resourses', []] } },
                                        ],
                                    },
                                },
                            },
                        },
                    },
                },
                { $project: { _lessons: 0 } },
                { $sort: { title: 1 } },
            ]);
            const subjects = raw.map(s => {
                const { _lessonData, ...rest } = s as any;
                const lessonUuids: string[] = (_lessonData || []).map((l: any) => String(l._id));
                const lessonSlugs: string[] = (_lessonData || []).map((l: any) => generateSlug(l.title));
                return {
                    ...rest,
                    slug: generateSlug(rest.title),
                    lessonIds: [...lessonUuids, ...lessonSlugs],
                };
            });
            cache.set(CACHE_KEY, subjects);
            res.json(subjects);
        } catch (error) {
            console.error('Get subjects error:', error);
            res.status(500).json({ error: 'Failed to get subjects' });
        }
    }

    // Get subject by slug — title-based scan (subjects are few, cached globally)
    static async getGuidanceBySlug(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { slug } = req.params;
            const CACHE_KEY = 'curriculum:all-guidances';
            let all = cache.get<any[]>(CACHE_KEY);
            if (!all) {
                all = await Guidance.find().lean();
                cache.set(CACHE_KEY, all, 300);
            }
            // Prefer stored slug field; fall back to computing from title
            const guidance = all!.find((g: any) =>
                g.slug === slug || generateSlug((g.title ?? '').trim()) === slug
            );
            if (!guidance) { res.status(404).json({ error: 'Guidance not found' }); return; }
            const resolvedSlug = guidance.slug ?? generateSlug((guidance.title ?? '').trim());
            const level = await Level.findById((guidance as any).levelId).lean();
            const school = level ? await School.findById((level as any).schoolId).lean() : null;
            const siblingCount = await Guidance.countDocuments({ levelId: (guidance as any).levelId });
            res.json({
                ...guidance,
                slug: resolvedSlug,
                implicit: siblingCount <= 1,
                level: level ? { _id: (level as any)._id, title: (level as any).title, slug: generateSlug((level as any).title) } : null,
                school: school ? { _id: (school as any)._id, title: (school as any).title, slug: generateSlug((school as any).title) } : null,
            });
        } catch (error) {
            console.error('Get guidance by slug error:', error);
            res.status(500).json({ error: 'Failed to get guidance' });
        }
    }

    // Walk the curriculum tree by title-slugs and return the resolved leaf.
    // Path segments come in as ?p=schoolSlug&p=levelSlug&p=(guidanceSlug|subjectSlug)&...
    // Up to 5 segments: school / level / (guidance?) / subject / lesson.
    // Guidance is optional when a level has exactly one guidance (e.g. Primaire/Collège
    // levels all have a single "General" guidance) — we auto-resolve through it.
    // Each step matches uniquely within its parent because we cleaned same-parent twins.
    static async resolveCurriculumPath(req: AuthRequest, res: Response): Promise<void> {
        try {
            const raw = (req.query as any).p;
            // Defensive decode: tolerate inputs that arrive single- or double-URL-encoded
            // (different Next.js versions return useParams segments at different decoding
            // levels for non-ASCII paths). We decode until a fixed point so the comparison
            // is always against raw Unicode.
            const decodeFully = (s: string): string => {
                let out = s, prev: string;
                for (let i = 0; i < 3; i++) {
                    try { prev = out; out = decodeURIComponent(out); if (out === prev) break; } catch { break; }
                }
                return out;
            };
            const segs: string[] = (Array.isArray(raw) ? raw : raw ? [raw] : []).map((s: string) => decodeFully(String(s)));
            if (segs.length === 0) { res.status(400).json({ error: 'No path segments' }); return; }

            const slug = (t?: string) => {
                const stripNonSlug = /[^a-z0-9؀-ۿ-]/g;
                const nfd = (t || '').toLowerCase().normalize('NFD');
                let out = '';
                for (const ch of nfd) {
                    const cp = ch.codePointAt(0)!;
                    if (cp >= 0x0300 && cp <= 0x036F) continue;
                    out += ch;
                }
                return out.replace(/\s+/g, '-').replace(stripNonSlug, '').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'x';
            };

            // school
            const schoolSlug = segs[0];
            const schools = await School.find({}).lean();
            const school = (schools as any[]).find(s => slug(s.title) === schoolSlug);
            if (!school) { res.status(404).json({ error: 'School not found' }); return; }
            const chain: any = { school: { _id: String(school._id), title: school.title, slug: slug(school.title) } };
            if (segs.length === 1) { res.json({ kind: 'school', chain }); return; }

            // level
            const levelSlug = segs[1];
            const levels = await Level.find({ schoolId: String(school._id) }).lean();
            const level = (levels as any[]).find(l => slug(l.title) === levelSlug);
            if (!level) { res.status(404).json({ error: 'Level not found' }); return; }
            chain.level = { _id: String(level._id), title: level.title, slug: slug(level.title) };
            if (segs.length === 2) { res.json({ kind: 'level', chain }); return; }

            // Try (guidance | subject) — guidance is implicit when only one exists.
            const guidances = await Guidance.find({ levelId: String(level._id) }).lean();
            const nextSlug = segs[2];

            // First try matching segs[2] explicitly against a guidance slug. If it matches,
            // the user wrote the guidance in the URL even if it was implicit (e.g. /…/General/…).
            // If it doesn't match and the level has only one guidance, treat segs[2] as a
            // subject slug and auto-resolve the guidance.
            let guidance: any = (guidances as any[]).find(g => slug(g.title) === nextSlug) || null;
            let guidanceExplicit = !!guidance;
            if (!guidance && guidances.length === 1) {
                guidance = guidances[0];
                guidanceExplicit = false;
            }
            if (!guidance) { res.status(404).json({ error: 'Guidance not found' }); return; }
            const guidanceIsOnly = guidances.length === 1;
            chain.guidance = {
                _id: String(guidance._id),
                title: guidance.title,
                slug: slug(guidance.title),
                // implicit = the URL omitted the guidance segment (only legal when the level
                // has a single guidance). When the user explicitly wrote it, implicit=false.
                implicit: guidanceIsOnly && !guidanceExplicit,
            };

            // If guidance was explicit (segs[2] matched a guidance slug) and there's no more, we're at the guidance level.
            if (!chain.guidance.implicit && segs.length === 3) {
                res.json({ kind: 'guidance', chain });
                return;
            }

            // subject — index into segs depends on whether guidance was implicit
            const subjectIdx = chain.guidance.implicit ? 2 : 3;
            if (segs.length === subjectIdx) {
                // Implicit guidance, no subject slug given → behave like a level landing.
                res.json({ kind: 'level', chain });
                return;
            }
            const subjectSlug = segs[subjectIdx];
            const subjects = await Subject.find({ guidanceId: String(guidance._id) }).lean();
            const subject = (subjects as any[]).find(s => slug(s.title) === subjectSlug);
            if (!subject) { res.status(404).json({ error: 'Subject not found' }); return; }
            chain.subject = { _id: String(subject._id), title: subject.title, slug: slug(subject.title) };
            if (segs.length === subjectIdx + 1) { res.json({ kind: 'subject', chain }); return; }

            // lesson
            const lessonSlug = segs[subjectIdx + 1];
            const lessons = await Lesson.find({ subjectId: String(subject._id) }).lean();
            const lesson = (lessons as any[]).find(l => slug(l.title) === lessonSlug);
            if (!lesson) { res.status(404).json({ error: 'Lesson not found' }); return; }
            chain.lesson = { _id: String(lesson._id), title: lesson.title, slug: slug(lesson.title) };
            res.json({ kind: 'lesson', chain });
        } catch (error) {
            console.error('Resolve curriculum path error:', error);
            res.status(500).json({ error: 'Failed to resolve path' });
        }
    }

    // Fetch a guidance by its canonical _id. Use this for in-app navigation; slugs are
    // not unique (multiple guidances share the same title slug — see find-guidance-collisions.ts).
    // Response includes the parent { level, school } and an `implicit` flag (true when the
    // level has exactly one guidance) so callers can construct the hierarchical /courses URL
    // without making N follow-up requests just to walk up the curriculum tree.
    static async getGuidanceById(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            if (!id) { res.status(400).json({ error: 'Invalid guidance ID' }); return; }
            const guidance = await Guidance.findById(id).lean();
            if (!guidance) { res.status(404).json({ error: 'Guidance not found' }); return; }
            const level = await Level.findById((guidance as any).levelId).lean();
            const school = level ? await School.findById((level as any).schoolId).lean() : null;
            const siblingCount = await Guidance.countDocuments({ levelId: (guidance as any).levelId });
            res.json({
                ...guidance,
                slug: generateSlug((guidance as any).title),
                implicit: siblingCount <= 1,
                level: level ? { _id: (level as any)._id, title: (level as any).title, slug: generateSlug((level as any).title) } : null,
                school: school ? { _id: (school as any)._id, title: (school as any).title, slug: generateSlug((school as any).title) } : null,
            });
        } catch (error) {
            console.error('Get guidance by id error:', error);
            res.status(500).json({ error: 'Failed to get guidance' });
        }
    }

    // Fetch a subject by its canonical _id. In-app navigation should always use this —
    // 298 subjects share only 27 unique title-slugs (e.g. 29 different "Education Islamique"
    // subjects exist across guidances), so slug-based lookup is silently wrong.
    static async getSubjectById(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            if (!id) { res.status(400).json({ error: 'Invalid subject ID' }); return; }
            const subject = await Subject.findById(id).lean();
            if (!subject) { res.status(404).json({ error: 'Subject not found' }); return; }
            res.json({ ...subject, slug: generateSlug((subject as any).title) });
        } catch (error) {
            console.error('Get subject by id error:', error);
            res.status(500).json({ error: 'Failed to get subject' });
        }
    }

    static async getSubjectBySlug(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { slug } = req.params;
            const CACHE_KEY = 'curriculum:all-subjects';
            let all = cache.get<any[]>(CACHE_KEY);
            if (!all) {
                all = await Subject.find().lean();
                cache.set(CACHE_KEY, all, 300);
            }
            const subject = all.find((s: any) =>
                s.slug === slug || generateSlug((s.title ?? '').trim()) === slug
            );
            if (!subject) { res.status(404).json({ error: 'Subject not found' }); return; }
            const resolvedSlug = subject.slug ?? generateSlug((subject.title ?? '').trim());
            res.json({ ...subject, slug: resolvedSlug });
        } catch (error) {
            console.error('Get subject by slug error:', error);
            res.status(500).json({ error: 'Failed to get subject' });
        }
    }

    // Get lessons by subject (cached) — includes slug field
    static async getLessons(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { subjectId } = req.params;
            if (!subjectId) { res.status(400).json({ error: 'Invalid subject ID' }); return; }

            const CACHE_KEY = `curriculum:lessons:${subjectId}`;
            const cached = cache.get<any[]>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            const raw = await Lesson.find({ subjectId }).sort({ title: 1 }).lean();
            const lessons = raw.map(l => ({ ...l, slug: generateSlug((l as any).title) }));
            cache.set(CACHE_KEY, lessons);
            res.json(lessons);
        } catch (error) {
            console.error('Get lessons error:', error);
            res.status(500).json({ error: 'Failed to get lessons' });
        }
    }

    // Sitemap-only: all levels as { levelSlug, schoolSlug } for building /explore/[school]/[level] URLs
    static async getAllLevelsForSitemap(_req: AuthRequest, res: Response): Promise<void> {
        try {
            const CACHE_KEY = 'sitemap:levels';
            const cached = cache.get<any[]>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            const [schools, levels] = await Promise.all([
                School.find({}, { title: 1 }).lean(),
                Level.find({}, { title: 1, schoolId: 1 }).lean(),
            ]);
            const schoolMap = new Map((schools as any[]).map(s => [String(s._id), generateSlug(s.title)]));
            // _id + schoolId are included so other sitemap helpers (guidances, subjects,
            // lessons) can join up to the full school/level chain without an extra DB hit.
            const result = (levels as any[])
                .filter(l => schoolMap.has(String(l.schoolId)))
                .map(l => ({
                    _id: l._id,
                    levelSlug: generateSlug(l.title),
                    schoolId: l.schoolId,
                    schoolSlug: schoolMap.get(String(l.schoolId)),
                }));
            cache.set(CACHE_KEY, result, 3600);
            res.json(result);
        } catch (error) {
            res.status(500).json({ error: 'Failed to get levels for sitemap' });
        }
    }

    // Sitemap-only: all guidances as { _id, slug }
    static async getAllGuidancesForSitemap(_req: AuthRequest, res: Response): Promise<void> {
        try {
            const CACHE_KEY = 'sitemap:guidances';
            const cached = cache.get<any[]>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            // levelId is included so the sitemap generator can join up to school+level
            // and emit the full hierarchical /courses/<school>/<level>/<guidance> URL.
            const raw = await Guidance.find({}, { title: 1, levelId: 1 }).lean();
            const result = raw.map((g: any) => ({ _id: g._id, slug: generateSlug(g.title), levelId: g.levelId }));
            cache.set(CACHE_KEY, result, 3600);
            res.json(result);
        } catch (error) {
            res.status(500).json({ error: 'Failed to get guidances for sitemap' });
        }
    }

    // Sitemap-only: all subjects with their guidanceId so the sitemap can build the full
    // hierarchical URL (school → level → guidance? → subject).
    static async getAllSubjectsForSitemap(_req: AuthRequest, res: Response): Promise<void> {
        try {
            const CACHE_KEY = 'sitemap:subjects';
            const cached = cache.get<any[]>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            const raw = await Subject.find({}, { title: 1, guidanceId: 1 }).lean();
            const result = raw.map((s: any) => ({ _id: s._id, slug: generateSlug(s.title), guidanceId: s.guidanceId }));
            cache.set(CACHE_KEY, result, 3600);
            res.json(result);
        } catch (error) {
            res.status(500).json({ error: 'Failed to get subjects for sitemap' });
        }
    }

    // Sitemap-only: all lessons with their subjectId so the sitemap can build the full
    // hierarchical URL. Title is omitted; only the slug is needed.
    static async getAllLessonsForSitemap(_req: AuthRequest, res: Response): Promise<void> {
        try {
            const CACHE_KEY = 'sitemap:lessons';
            const cached = cache.get<any[]>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            const raw = await Lesson.find({}, { title: 1, subjectId: 1 }).lean();
            const result = raw.map((l: any) => ({ _id: l._id, slug: generateSlug(l.title), subjectId: l.subjectId }));
            cache.set(CACHE_KEY, result, 3600);
            res.json(result);
        } catch (error) {
            res.status(500).json({ error: 'Failed to get lessons for sitemap' });
        }
    }

    // Get lesson by slug — two-phase: lightweight slug index → full lesson by _id
    static async getLessonBySlug(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { slug } = req.params;

            // Per-slug cache: zero DB cost on repeat visits (1hr TTL)
            const SLUG_CACHE = `lesson:slug:${slug}`;
            const cached = cache.get<any>(SLUG_CACHE);
            if (cached) { res.json(cached); return; }

            // Lightweight slug index: only title + _id + subjectId (far smaller than full docs)
            const INDEX_CACHE = 'curriculum:lesson-slug-index';
            let index = cache.get<Array<{ _id: string; title: string; subjectId: string }>>(INDEX_CACHE);
            if (!index) {
                index = (await Lesson.find({}, { title: 1, subjectId: 1 }).lean()) as any[];
                cache.set(INDEX_CACHE, index, 3600); // 1 hour — slugs don't change
            }

            const meta = (index as any[]).find((l: any) => generateSlug(l.title) === slug);
            if (!meta) { res.status(404).json({ error: 'Lesson not found' }); return; }

            // Fetch full lesson by _id (indexed)
            const lesson = await Lesson.findById(meta._id).lean();
            if (!lesson) { res.status(404).json({ error: 'Lesson not found' }); return; }

            const result = { ...lesson, slug };
            cache.set(SLUG_CACHE, result, 3600); // cache full lesson per-slug for 1 hour
            res.json(result);
        } catch (error) {
            console.error('Get lesson by slug error:', error);
            res.status(500).json({ error: 'Failed to get lesson' });
        }
    }

    // Get lesson by ID
    static async getLessonById(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { lessonId } = req.params;
            if (!lessonId) { res.status(400).json({ error: 'Invalid lesson ID' }); return; }
            const lesson = await Lesson.findById(lessonId).lean();

            if (!lesson) {
                res.status(404).json({ error: 'Lesson not found' });
                return;
            }

            res.json({ ...lesson, slug: generateSlug((lesson as any).title) });
        } catch (error) {
            console.error('Get lesson error:', error);
            res.status(500).json({ error: 'Failed to get lesson' });
        }
    }

    // Create School
    static async createSchool(req: AuthRequest, res: Response): Promise<void> {
        try {
            const school = await School.create(req.body);
            cache.del('curriculum:schools');
            res.status(201).json(school);
        } catch (error) {
            console.error('Create school error:', error);
            res.status(500).json({ error: 'Failed to create school' });
        }
    }

    // Create Level
    static async createLevel(req: AuthRequest, res: Response): Promise<void> {
        try {
            const level = await Level.create(req.body);
            cache.invalidatePrefix('curriculum:levels');
            res.status(201).json(level);
        } catch (error) {
            console.error('Create level error:', error);
            res.status(500).json({ error: 'Failed to create level' });
        }
    }

    // Create Guidance
    static async createGuidance(req: AuthRequest, res: Response): Promise<void> {
        try {
            const guidance = await Guidance.create(req.body);
            cache.invalidatePrefix('curriculum:guidances');
            res.status(201).json(guidance);
        } catch (error) {
            console.error('Create guidance error:', error);
            res.status(500).json({ error: 'Failed to create guidance' });
        }
    }

    // Create Subject
    static async createSubject(req: AuthRequest, res: Response): Promise<void> {
        try {
            const subject = await Subject.create(req.body);
            cache.invalidatePrefix('curriculum:subjects');
            res.status(201).json(subject);
        } catch (error) {
            console.error('Create subject error:', error);
            res.status(500).json({ error: 'Failed to create subject' });
        }
    }

    // Create Lesson
    static async createLesson(req: AuthRequest, res: Response): Promise<void> {
        try {
            const lesson = await Lesson.create(req.body);
            invalidateLessonRelatedCaches();
            res.status(201).json(lesson);
        } catch (error) {
            console.error('Create lesson error:', error);
            res.status(500).json({ error: 'Failed to create lesson' });
        }
    }

    // Upsert Guidance Stats (Legacy/Admin)
    static async upsertGuidanceStats(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { guidanceId, ...stats } = req.body;

            let report = await Report.findOne({ type: 'dashboard_stats' });
            if (!report) {
                report = new Report({ type: 'dashboard_stats', levelsStat: [] });
            }

            const levelIndex = report.levelsStat.findIndex(l => l.guidanceId === guidanceId);
            if (levelIndex > -1) {
                report.levelsStat[levelIndex] = { ...report.levelsStat[levelIndex], ...stats };
            } else {
                report.levelsStat.push({ guidanceId, ...stats });
            }

            await report.save();
            res.json(report.levelsStat[levelIndex > -1 ? levelIndex : report.levelsStat.length - 1]);
        } catch (error) {
            console.error('Upsert guidance stats error:', error);
            res.status(500).json({ error: 'Failed to upsert guidance stats' });
        }
    }

    // Get Guidance Stats
    static async getGuidanceStats(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { guidanceId } = req.params;
            const report = await Report.findOne({ type: 'dashboard_stats' });

            if (!report) {
                res.status(404).json({ error: 'Stats report not found' });
                return;
            }

            const stats = report.levelsStat.find(l => l.guidanceId === guidanceId);

            if (!stats) {
                res.status(404).json({ error: 'Stats not found for this guidance' });
                return;
            }

            res.json(stats);
        } catch (error) {
            console.error('Get guidance stats error:', error);
            res.status(500).json({ error: 'Failed to get guidance stats' });
        }
    }

    // Recalculate all stats from real DB data and persist to Report document
    static async recalculateAllStats(_req: AuthRequest, res: Response): Promise<void> {
        try {
            // Load all guidances, subjects, and lessons in parallel
            const [guidances, subjects, lessons, totalUsers, totalLevels, newsAgg, contribAgg, feedbackAgg] = await Promise.all([
                Guidance.find().lean(),
                Subject.find().lean(),
                Lesson.find().lean(),
                User.countDocuments(),
                Level.countDocuments(),
                News.aggregate([{ $group: { _id: '$category', count: { $sum: 1 } } }]),
                Contribution.aggregate([
                    { $group: { _id: '$status', count: { $sum: 1 } } },
                ]),
                Feedback.aggregate([
                    { $group: { _id: '$type', count: { $sum: 1 } } },
                ]),
            ]);

            // Build lookup maps for fast access
            const subjectsByGuidance = new Map<string, string[]>();
            for (const s of subjects) {
                const arr = subjectsByGuidance.get(s.guidanceId) ?? [];
                arr.push(String(s._id));
                subjectsByGuidance.set(s.guidanceId, arr);
            }

            const lessonsBySubject = new Map<string, typeof lessons>();
            for (const l of lessons) {
                const arr = lessonsBySubject.get(l.subjectId) ?? [];
                arr.push(l);
                lessonsBySubject.set(l.subjectId, arr);
            }

            // Per-guidance stats
            const levelsStat = guidances.map(g => {
                const gSubjectIds = subjectsByGuidance.get(String(g._id)) ?? [];
                const gLessons = gSubjectIds.flatMap(sid => lessonsBySubject.get(sid) ?? []);

                let pdfs = 0, videos = 0, exercises = 0, exams = 0;
                for (const l of gLessons) {
                    pdfs += l.coursesPdf?.length ?? 0;
                    videos += l.videos?.length ?? 0;
                    exercises += l.exercices?.length ?? 0;
                    exams += l.exams?.length ?? 0;
                }

                return {
                    guidanceId: String(g._id),
                    title: g.title,
                    totalSubjects: gSubjectIds.length,
                    totalLessons: gLessons.length,
                    totalPdfs: pdfs,
                    totalVideos: videos,
                    totalExercises: exercises,
                    totalExams: exams,
                    totalResources: pdfs + videos + exercises + exams,
                };
            });

            // Overall totals
            let totalPdfs = 0, totalVideos = 0, totalExercises = 0, totalExams = 0;
            for (const l of lessons) {
                totalPdfs += l.coursesPdf?.length ?? 0;
                totalVideos += l.videos?.length ?? 0;
                totalExercises += l.exercices?.length ?? 0;
                totalExams += l.exams?.length ?? 0;
            }

            const totalResources = totalPdfs + totalVideos + totalExercises + totalExams;
            const overallStat = {
                totalPdfs,
                totalVideos,
                totalExercises,
                totalExams,
                totalLessons: lessons.length,
                totalSubjects: subjects.length,
                totalGuidances: guidances.length,
                totalLevels,
                totalResources,
                totalItems: totalResources,
                totalUsers,
                totalNews: newsAgg.reduce((s, n) => s + n.count, 0),
            };

            // News by category
            const newsStat = newsAgg.map(n => ({ category: n._id ?? 'unknown', count: n.count }));

            // Contribution stats
            const contribMap = Object.fromEntries(contribAgg.map(c => [c._id, c.count]));
            const contributionStat = {
                total: (contribMap['pending'] ?? 0) + (contribMap['approved'] ?? 0) + (contribMap['rejected'] ?? 0),
                pending: contribMap['pending'] ?? 0,
                approved: contribMap['approved'] ?? 0,
                rejected: contribMap['rejected'] ?? 0,
                byGuidance: [],
            };

            // Feedback stats
            const feedbackStat = {
                total: feedbackAgg.reduce((s, f) => s + f.count, 0),
                byType: feedbackAgg.map(f => ({ type: f._id, count: f.count })),
            };

            // Persist
            const report = await Report.findOneAndUpdate(
                { type: 'dashboard_stats' },
                { levelsStat, newsStat, contributionStat, feedbackStat, overallStat },
                { upsert: true, new: true }
            );

            cache.del('stats:global');
            res.json(report);
        } catch (error) {
            console.error('Recalculate stats error:', error);
            res.status(500).json({ error: 'Failed to recalculate stats' });
        }
    }

    // Get Global Stats (cached 2 min)
    static async getGlobalStats(_req: AuthRequest, res: Response): Promise<void> {
        try {
            const CACHE_KEY = 'stats:global';
            const cached = cache.get<any>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            const report = await Report.findOne({ type: 'dashboard_stats' }).lean();
            const result = report ?? {
                type: 'dashboard_stats',
                levelsStat: [],
                newsStat: [],
                contributionStat: { total: 0, pending: 0, approved: 0, rejected: 0, byGuidance: [] },
                feedbackStat: { total: 0, byType: [] },
                overallStat: { totalPdfs: 0, totalVideos: 0, totalExercises: 0, totalExams: 0, totalLessons: 0, totalSubjects: 0, totalGuidances: 0, totalLevels: 0, totalResources: 0, totalItems: 0, totalUsers: 0, totalNews: 0 },
            };
            cache.set(CACHE_KEY, result, 2 * 60_000);
            res.json(result);
        } catch (error) {
            console.error('Get global stats error:', error);
            res.status(500).json({ error: 'Failed to get global stats' });
        }
    }

    // Update Methods
    static async updateSchool(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const school = await School.findByIdAndUpdate(id, req.body, { new: true });
            if (!school) {
                res.status(404).json({ error: 'School not found' });
                return;
            }
            cache.del('curriculum:schools');
            res.json(school);
        } catch (error) {
            console.error('Update school error:', error);
            res.status(500).json({ error: 'Failed to update school' });
        }
    }

    static async updateLevel(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const level = await Level.findByIdAndUpdate(id, req.body, { new: true });
            if (!level) {
                res.status(404).json({ error: 'Level not found' });
                return;
            }
            cache.invalidatePrefix('curriculum:levels');
            res.json(level);
        } catch (error) {
            console.error('Update level error:', error);
            res.status(500).json({ error: 'Failed to update level' });
        }
    }

    static async updateGuidance(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const guidance = await Guidance.findByIdAndUpdate(id, req.body, { new: true });
            if (!guidance) {
                res.status(404).json({ error: 'Guidance not found' });
                return;
            }
            cache.invalidatePrefix('curriculum:guidances');
            res.json(guidance);
        } catch (error) {
            console.error('Update guidance error:', error);
            res.status(500).json({ error: 'Failed to update guidance' });
        }
    }

    static async updateSubject(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const subject = await Subject.findByIdAndUpdate(id, req.body, { new: true });
            if (!subject) {
                res.status(404).json({ error: 'Subject not found' });
                return;
            }
            cache.invalidatePrefix('curriculum:subjects');
            res.json(subject);
        } catch (error) {
            console.error('Update subject error:', error);
            res.status(500).json({ error: 'Failed to update subject' });
        }
    }

    static async updateLesson(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const lesson = await Lesson.findByIdAndUpdate(id, req.body, { new: true });
            if (!lesson) {
                res.status(404).json({ error: 'Lesson not found' });
                return;
            }
            invalidateLessonRelatedCaches();
            res.json(lesson);
        } catch (error) {
            console.error('Update lesson error:', error);
            res.status(500).json({ error: 'Failed to update lesson' });
        }
    }

    // Delete Methods
    static async deleteSchool(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const school = await School.findByIdAndDelete(id);
            if (!school) {
                res.status(404).json({ error: 'School not found' });
                return;
            }
            cache.del('curriculum:schools');
            res.json({ message: 'School deleted successfully' });
        } catch (error) {
            console.error('Delete school error:', error);
            res.status(500).json({ error: 'Failed to delete school' });
        }
    }

    static async deleteLevel(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const level = await Level.findByIdAndDelete(id);
            if (!level) {
                res.status(404).json({ error: 'Level not found' });
                return;
            }
            cache.invalidatePrefix('curriculum:levels');
            res.json({ message: 'Level deleted successfully' });
        } catch (error) {
            console.error('Delete level error:', error);
            res.status(500).json({ error: 'Failed to delete level' });
        }
    }

    static async deleteGuidance(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const guidance = await Guidance.findByIdAndDelete(id);
            if (!guidance) {
                res.status(404).json({ error: 'Guidance not found' });
                return;
            }
            cache.invalidatePrefix('curriculum:guidances');
            res.json({ message: 'Guidance deleted successfully' });
        } catch (error) {
            console.error('Delete guidance error:', error);
            res.status(500).json({ error: 'Failed to delete guidance' });
        }
    }

    static async deleteSubject(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const subject = await Subject.findByIdAndDelete(id);
            if (!subject) {
                res.status(404).json({ error: 'Subject not found' });
                return;
            }
            cache.invalidatePrefix('curriculum:subjects');
            res.json({ message: 'Subject deleted successfully' });
        } catch (error) {
            console.error('Delete subject error:', error);
            res.status(500).json({ error: 'Failed to delete subject' });
        }
    }

    static async deleteLesson(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { id } = req.params;
            const lesson = await Lesson.findByIdAndDelete(id);
            if (!lesson) {
                res.status(404).json({ error: 'Lesson not found' });
                return;
            }
            invalidateLessonRelatedCaches();
            res.json({ message: 'Lesson deleted successfully' });
        } catch (error) {
            console.error('Delete lesson error:', error);
            res.status(500).json({ error: 'Failed to delete lesson' });
        }
    }

    // Contribute Resource
    static async contribute(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { subjectId, lessonId, newLessonTitle, resourceTitle, notes } = req.body;
            const file = req.file;

            if (!file || !subjectId || !resourceTitle) {
                res.status(400).json({ error: 'Missing required fields' });
                return;
            }

            let targetLesson;

            if (newLessonTitle) {
                // Create a new lesson
                const lessonCount = await Lesson.countDocuments();
                const newId = `lesson-${lessonCount + 1}-${Date.now()}`;
                targetLesson = new Lesson({
                    _id: newId,
                    title: newLessonTitle,
                    subjectId: subjectId,
                    coursesPdf: []
                });
                await targetLesson.save();
            } else if (lessonId && lessonId !== 'contribution') {
                targetLesson = await Lesson.findById(lessonId);
            }

            const url = r2Url((file as any).key);

            // Add resource to coursesPdf if a target lesson was found
            if (targetLesson) {
                if (!targetLesson.coursesPdf) targetLesson.coursesPdf = [];
                targetLesson.coursesPdf.push({
                    title: resourceTitle,
                    url: url,
                    type: file.mimetype.startsWith('image/') ? 'Image' : 'PDF'
                });
                await targetLesson.save();
            }

            // Create a new Contribution record
            const contribution = new Contribution({
                userId: req.userId,
                resourceTitle,
                notes: notes?.trim() || '',
                url: url,
                subjectId,
                lessonId: targetLesson ? targetLesson._id : 'general',
                status: 'pending'
            });
            await contribution.save();

            // A lesson's resources (or a whole new lesson) changed — drop all derived caches
            // so the subject listing and cards reflect the new resource counts immediately.
            if (targetLesson) invalidateLessonRelatedCaches();

            res.status(201).json({
                message: 'Resource contributed successfully',
                lesson: targetLesson
            });
        } catch (error) {
            console.error('Contribute resource error:', error);
            res.status(500).json({ error: 'Failed to contribute resource' });
        }
    }

    // Get Contributions Summary for CircleRing
    static async getContributionsSummary(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { guidanceId } = req.query as { guidanceId?: string };

            // If guidanceId provided, restrict to subjects in that guidance
            let matchStage: Record<string, unknown> = {};
            if (guidanceId) {
                const guidanceSubjects = await Subject.find({ guidanceId }, '_id');
                const subjectIds = guidanceSubjects.map(s => s._id.toString());
                matchStage = { subjectId: { $in: subjectIds } };
            }

            const summaryData = await Contribution.aggregate([
                ...(Object.keys(matchStage).length ? [{ $match: matchStage }] : []),
                { $group: { _id: '$userId', count: { $sum: 1 } } },
                { $sort: { count: -1 } }
            ]);

            const userIds = summaryData.map(d => d._id);
            const users = await User.find({ _id: { $in: userIds } }, 'displayName photoURL subscription').lean();
            const userMap = new Map(users.map(u => [u._id.toString(), u]));

            const result = summaryData.map(d => {
                const user = userMap.get(d._id.toString());
                return {
                    userId: d._id,
                    contributions: d.count,
                    displayName: user?.displayName || 'Unknown Member',
                    photoURL: user?.photoURL || null,
                    isPremium: (user as any)?.isPremium || false
                };
            }).filter(u => u.displayName !== 'Unknown Member');

            // Pad with other users (top by points) to populate the CircleRing
            if (result.length < 60) {
                const padLimit = 60 - result.length;
                const otherUsers = await User.find({ _id: { $nin: userIds } }, 'displayName photoURL isPremium points')
                    .sort({ points: -1 })
                    .limit(padLimit);

                for (const u of otherUsers) {
                    if (u.displayName) {
                        result.push({
                            userId: u._id,
                            contributions: 0,
                            displayName: u.displayName,
                            photoURL: u.photoURL || null,
                            isPremium: u.isPremium || false
                        });
                    }
                }
            }

            res.json(result);
        } catch (error) {
            console.error('Get contributions summary error:', error);
            res.status(500).json({ error: 'Failed to get contributions summary' });
        }
    }

    // Get Recent Contributions for Feed
    static async getRecentContributions(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { guidanceId } = req.query as { guidanceId?: string };

            // Filter to subjects in the user's guidance path if provided
            let filter: Record<string, unknown> = {};
            if (guidanceId) {
                const guidanceSubjects = await Subject.find({ guidanceId }, '_id');
                const subjectIds = guidanceSubjects.map(s => s._id.toString());
                filter = { subjectId: { $in: subjectIds } };
            }

            const recent = await Contribution.find(filter)
                .sort({ createdAt: -1 })
                .limit(20);

            const userIds = [...new Set(recent.map(c => c.userId))];
            const subjectIds = [...new Set(recent.map(c => c.subjectId).filter(id => id))];
            const lessonIds = [...new Set(recent.map(c => c.lessonId).filter(id => id && id !== 'contribution'))];

            const [users, subjects, lessons] = await Promise.all([
                User.find({ _id: { $in: userIds } }, 'displayName photoURL subscription').lean(),
                Subject.find({ _id: { $in: subjectIds } }, 'title').lean(),
                Lesson.find({ _id: { $in: lessonIds } }, 'title').lean(),
            ]);

            const userMap = new Map(users.map(u => [u._id.toString(), u]));
            const subjectMap = new Map(subjects.map(s => [s._id.toString(), s]));
            const lessonMap = new Map(lessons.map(l => [l._id.toString(), l]));

            const result = recent.map(c => {
                const user = userMap.get(c.userId.toString());
                const subject = subjectMap.get(c.subjectId?.toString() || '');
                const lesson = lessonMap.get(c.lessonId?.toString() || '');

                return {
                    ...c.toObject(),
                    subjectTitle: subject?.title || 'General',
                    lessonTitle: lesson?.title || 'General',
                    user: {
                        displayName: user?.displayName || 'Unknown Member',
                        photoURL: user?.photoURL || null,
                        isPremium: (user as any)?.isPremium || false
                    }
                };
            });

            res.json(result);
        } catch (error) {
            console.error('Get recent contributions error:', error);
            res.status(500).json({ error: 'Failed to get recent contributions' });
        }
    }

    // Get all school services
    static async getSchoolServices(_req: AuthRequest, res: Response): Promise<void> {
        try {
            const services = await SchoolService.find({ isActive: true }).sort({ order: 1 });
            res.json(services);
        } catch (error) {
            console.error('Get school services error:', error);
            res.status(500).json({ error: 'Failed to get school services' });
        }
    }

    // Create a school service (primarily for script/admin)
    static async createSchoolService(req: AuthRequest, res: Response): Promise<void> {
        try {
            const service = await SchoolService.create(req.body);
            res.status(201).json(service);
        } catch (error) {
            console.error('Create school service error:', error);
            res.status(500).json({ error: 'Failed to create school service' });
        }
    }

    // Update a school service
    static async updateSchoolService(req: AuthRequest, res: Response): Promise<void> {
        try {
            const service = await SchoolService.findByIdAndUpdate(req.params.id, req.body, { new: true });
            if (!service) { res.status(404).json({ error: 'Service not found' }); return; }
            res.json(service);
        } catch (error) {
            res.status(500).json({ error: 'Failed to update service' });
        }
    }

    // Delete a school service
    static async deleteSchoolService(req: AuthRequest, res: Response): Promise<void> {
        try {
            await SchoolService.findByIdAndDelete(req.params.id);
            res.json({ message: 'Service deleted' });
        } catch (error) {
            res.status(500).json({ error: 'Failed to delete service' });
        }
    }

    // Admin: Get all contributions
    static async getAllContributions(req: AuthRequest, res: Response): Promise<void> {
        try {
            const limit = Math.min(Math.max(1, parseInt((req.query as any).limit) || 200), 500);
            const contributions = await Contribution.find({}).sort({ createdAt: -1 }).limit(limit).lean();
            const userIds = [...new Set(contributions.map(c => c.userId))];
            const subjectIds = [...new Set(contributions.map(c => c.subjectId).filter(Boolean))];
            const lessonIds = [...new Set(contributions.map(c => c.lessonId).filter(id => id && id !== 'general'))];
            const [users, subjects, lessons] = await Promise.all([
                User.find({ _id: { $in: userIds } }, 'displayName email photoURL').lean(),
                Subject.find({ _id: { $in: subjectIds } }, 'title').lean(),
                Lesson.find({ _id: { $in: lessonIds } }, 'title').lean(),
            ]);
            const userMap = new Map(users.map(u => [u._id.toString(), u]));
            const subjectMap = new Map(subjects.map(s => [s._id.toString(), s]));
            const lessonMap = new Map(lessons.map(l => [l._id.toString(), l]));
            const result = contributions.map(c => ({
                ...c,
                user: userMap.get(c.userId.toString()) || null,
                subjectTitle: subjectMap.get(c.subjectId?.toString() || '')?.title || '—',
                lessonTitle: lessonMap.get(c.lessonId?.toString() || '')?.title || '—',
            }));
            res.json(result);
        } catch (error) {
            res.status(500).json({ error: 'Failed to get contributions' });
        }
    }

    // Admin: Update contribution status
    static async updateContributionStatus(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { status } = req.body;
            if (!['pending', 'approved', 'rejected'].includes(status)) { res.status(400).json({ error: 'Invalid status' }); return; }
            const c = await Contribution.findByIdAndUpdate(req.params.id, { status }, { new: true });
            if (!c) { res.status(404).json({ error: 'Not found' }); return; }
            res.json(c);
        } catch (error) {
            res.status(500).json({ error: 'Failed to update status' });
        }
    }

    // Admin: Delete contribution
    static async deleteContribution(req: AuthRequest, res: Response): Promise<void> {
        try {
            await Contribution.findByIdAndDelete(req.params.id);
            res.json({ message: 'Contribution deleted' });
        } catch (error) {
            res.status(500).json({ error: 'Failed to delete contribution' });
        }
    }

    // Count total resources across all lessons in a guidance branch
    static async getGuidanceResourceCount(req: AuthRequest, res: Response): Promise<void> {
        try {
            const { guidanceId } = req.params;
            if (!guidanceId) { res.status(400).json({ error: 'Invalid guidance ID' }); return; }

            const CACHE_KEY = `guidance-resource-count:${guidanceId}`;
            const cached = cache.get<{ total: number; bySubject: Record<string, number> }>(CACHE_KEY);
            if (cached) { res.json(cached); return; }

            // Get all subjects for this guidance
            const subjects = await Subject.find({ guidanceId }, '_id').lean();
            const subjectIds = subjects.map(s => s._id);

            // Get all lessons for these subjects, only fetch array lengths
            const lessons = await Lesson.find(
                { subjectId: { $in: subjectIds } },
                'subjectId coursesPdf videos exercices exams resourses'
            ).lean();

            let total = 0;
            const bySubject: Record<string, number> = {};

            for (const lesson of lessons) {
                const count =
                    (lesson.coursesPdf?.length || 0) +
                    (lesson.videos?.length || 0) +
                    (lesson.exercices?.length || 0) +
                    (lesson.exams?.length || 0) +
                    (lesson.resourses?.length || 0);
                total += count;
                const sid = String(lesson.subjectId);
                bySubject[sid] = (bySubject[sid] || 0) + count;
            }

            const result = { total, bySubject };
            cache.set(CACHE_KEY, result, 600); // cache 10 min
            res.json(result);
        } catch (error) {
            console.error('Get guidance resource count error:', error);
            res.status(500).json({ error: 'Failed to count resources' });
        }
    }
}
