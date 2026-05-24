/**
 * One-time cleanup for corrupted progress.lessons entries.
 *
 * Fixes per user:
 *   1. Duplicate entries with the same lessonId → merged (union of completedResources,
 *      max totalResourcesCount, sum totalTimeSpent, latest lastAccessed, any isFavorite).
 *   2. Entries with totalResourcesCount=0 → re-fetched from the live Lesson document.
 *   3. Empty/wrong subjectId → set to the lesson's actual subjectId.
 *   4. Orphaned entries (lessonId doesn't match any current lesson) → dropped only if
 *      they have no completedResources. Entries with done>0 are preserved (data we don't
 *      want to lose) and flagged in the report.
 *
 * Usage:
 *   npx tsx scripts/repair-progress.ts                 # dry-run, all users
 *   npx tsx scripts/repair-progress.ts --apply         # write changes, all users
 *   npx tsx scripts/repair-progress.ts --email X       # dry-run, one user
 *   npx tsx scripts/repair-progress.ts --email X --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;
const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const emailIdx = args.indexOf('--email');
const EMAIL_FILTER = emailIdx >= 0 ? args[emailIdx + 1] : null;

function lessonResourceTotal(l: any): number {
    return (l.coursesPdf?.length || 0)
        + (l.videos?.length || 0)
        + (l.exercices?.length || 0)
        + (l.exams?.length || 0)
        + (l.resourses?.length || 0);
}

function mergeLessonEntries(a: any, b: any): any {
    const set = new Set<string>([...(a.completedResources || []), ...(b.completedResources || [])]);
    const dateA = a.lastAccessed ? new Date(a.lastAccessed).getTime() : 0;
    const dateB = b.lastAccessed ? new Date(b.lastAccessed).getTime() : 0;
    return {
        lessonId: a.lessonId,
        subjectId: a.subjectId || b.subjectId || '',
        isFavorite: !!(a.isFavorite || b.isFavorite),
        lastAccessed: new Date(Math.max(dateA, dateB)),
        totalTimeSpent: (a.totalTimeSpent || 0) + (b.totalTimeSpent || 0),
        completedResources: [...set],
        totalResourcesCount: Math.max(a.totalResourcesCount || 0, b.totalResourcesCount || 0),
    };
}

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;
    const users = db.collection('users');
    const lessons = db.collection('lessons');

    const filter: any = { 'progress.lessons.0': { $exists: true } };
    if (EMAIL_FILTER) filter.email = EMAIL_FILTER;

    const cursor = users.find(filter, { projection: { email: 1, 'progress.lessons': 1 } });
    let usersScanned = 0, usersWritten = 0;
    const totals = { dupes: 0, totalZeroFixed: 0, subjectIdFixed: 0, droppedOrphans: 0, preservedOrphans: 0 };

    while (await cursor.hasNext()) {
        const u: any = await cursor.next();
        usersScanned++;
        const original: any[] = u.progress?.lessons || [];
        if (original.length === 0) continue;

        // Step 1: dedupe by lessonId
        const merged = new Map<string, any>();
        let dupCount = 0;
        for (const e of original) {
            if (!e?.lessonId) continue;
            if (merged.has(e.lessonId)) {
                merged.set(e.lessonId, mergeLessonEntries(merged.get(e.lessonId), e));
                dupCount++;
            } else {
                merged.set(e.lessonId, { ...e });
            }
        }

        // Step 2: look up each lesson to fix total/subjectId and identify orphans
        const lessonIds = [...merged.keys()];
        const lessonDocs = await lessons.find({ _id: { $in: lessonIds as any } }).toArray();
        const byLessonId = new Map(lessonDocs.map((l: any) => [String(l._id), l]));

        let totalZeroFixed = 0, subjectFixed = 0, droppedOrphans = 0, preservedOrphans = 0;
        const cleaned: any[] = [];
        for (const e of merged.values()) {
            const l: any = byLessonId.get(String(e.lessonId));
            if (!l) {
                // orphaned — lesson no longer exists
                if ((e.completedResources?.length || 0) > 0) {
                    // user has real done count here; preserve but flag
                    cleaned.push(e);
                    preservedOrphans++;
                } else {
                    droppedOrphans++;
                }
                continue;
            }
            const realTotal = lessonResourceTotal(l);
            const realSubject = String(l.subjectId || '');
            const out: any = { ...e };
            if ((out.totalResourcesCount || 0) === 0 && realTotal > 0) {
                out.totalResourcesCount = realTotal;
                totalZeroFixed++;
            }
            if (!out.subjectId || out.subjectId !== realSubject) {
                out.subjectId = realSubject;
                subjectFixed++;
            }
            cleaned.push(out);
        }

        const changed = dupCount > 0 || totalZeroFixed > 0 || subjectFixed > 0 || droppedOrphans > 0;
        if (changed) {
            totals.dupes += dupCount;
            totals.totalZeroFixed += totalZeroFixed;
            totals.subjectIdFixed += subjectFixed;
            totals.droppedOrphans += droppedOrphans;
            totals.preservedOrphans += preservedOrphans;
            console.log(`${u.email}: ${original.length} → ${cleaned.length} entries  |  dupes=${dupCount} total=0→fix=${totalZeroFixed} subjId-fix=${subjectFixed} dropped-orphan=${droppedOrphans} kept-orphan=${preservedOrphans}`);
            if (APPLY) {
                await users.updateOne({ _id: u._id }, { $set: { 'progress.lessons': cleaned } });
                usersWritten++;
            }
        }
    }

    console.log(`\n${APPLY ? 'APPLIED' : 'DRY-RUN'}: scanned=${usersScanned} ${APPLY ? 'written' : 'would-write'}=${usersWritten || Object.values(totals).reduce((a, b) => a + b, 0) > 0 ? 'see lines above' : '0'}`);
    console.log(`Totals: ${JSON.stringify(totals)}`);
    if (!APPLY) console.log(`\nRun again with --apply to write the changes.`);

    await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
