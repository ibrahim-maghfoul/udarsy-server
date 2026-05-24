import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;
const PROBE_LESSON_ID = '0bba28b1-1460-46b1-98c7-6e75f83565f9';

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;
    const users = db.collection('users');

    const matches = await users.find(
        { 'progress.lessons.lessonId': PROBE_LESSON_ID },
        { projection: { email: 1, displayName: 1, 'progress.lessons': 1 } }
    ).toArray();

    console.log(`Users with lessonId ${PROBE_LESSON_ID}: ${matches.length}`);
    for (const u of matches as any[]) {
        console.log(`\n${u.email} (${u.displayName}) — ${u.progress?.lessons?.length} total entries`);
        const matched = (u.progress?.lessons || []).filter((l: any) => l.lessonId === PROBE_LESSON_ID);
        for (const m of matched) {
            console.log(`   subjectId=${m.subjectId}  done=${m.completedResources?.length ?? 0}  total=${m.totalResourcesCount ?? 0}  fav=${m.isFavorite}`);
        }
    }

    // Also: do any users have actual duplicate lessonIds in their progress?
    console.log('\n\n=== Duplicate lessonId scan across all users ===');
    const allUsers = await users.find(
        { 'progress.lessons.0': { $exists: true } },
        { projection: { email: 1, 'progress.lessons.lessonId': 1 } }
    ).toArray();

    for (const u of allUsers as any[]) {
        const ids = (u.progress?.lessons || []).map((l: any) => l.lessonId);
        const counts: Record<string, number> = {};
        for (const id of ids) counts[id] = (counts[id] || 0) + 1;
        const dupes = Object.entries(counts).filter(([, n]) => n > 1);
        if (dupes.length > 0) {
            console.log(`${u.email}: ${dupes.length} duplicate lessonIds`);
            for (const [id, n] of dupes) console.log(`   ${id} × ${n}`);
        }
    }

    await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
