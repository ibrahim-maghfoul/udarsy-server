import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;
const EMAIL = process.env.INSPECT_EMAIL || 'ibrahim.maghfoul@gmail.com';

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;
    const users = db.collection('users');
    const guidances = db.collection('guidances');
    const subjects = db.collection('subjects');

    const user: any = await users.findOne({ email: EMAIL });
    if (!user) { console.log(`No user with email ${EMAIL}`); await mongoose.disconnect(); return; }

    console.log(`\n=== USER ${EMAIL} ===`);
    console.log('selectedPath:', JSON.stringify(user.selectedPath));
    const gid = user.selectedPath?.guidanceId;
    if (gid) {
        const g: any = await guidances.findOne({ _id: gid });
        console.log('selectedPath guidance title:', g?.title ?? '(not found)');
    }

    const lessons: any[] = user.progress?.lessons ?? [];
    console.log(`\nprogress.lessons count: ${lessons.length}`);

    // Duplicate detection by lessonId
    const seen = new Map<string, number>();
    for (const l of lessons) seen.set(l.lessonId, (seen.get(l.lessonId) ?? 0) + 1);
    const dups = [...seen.entries()].filter(([, n]) => n > 1);
    console.log(`\n=== DUPLICATE lessonId entries ===`);
    if (!dups.length) console.log('  none');
    for (const [lid, n] of dups) {
        console.log(`  ${lid} appears ${n}x:`);
        for (const l of lessons.filter(x => x.lessonId === lid)) {
            console.log(`      subjectId=${l.subjectId} done=${l.completedResources?.length ?? 0} total=${l.totalResourcesCount ?? 0}`);
        }
    }

    // Entries with totalResourcesCount = 0 but completed > 0
    console.log(`\n=== entries with total=0 but done>0 (junk) ===`);
    const junk = lessons.filter(l => (l.totalResourcesCount ?? 0) === 0 && (l.completedResources?.length ?? 0) > 0);
    console.log(`  count: ${junk.length}`);

    // Group progress by guidance (resolve subjectId -> guidance)
    const subjIds = [...new Set(lessons.map(l => l.subjectId).filter(Boolean))];
    const subjDocs = await subjects.find({ _id: { $in: subjIds as any } }).toArray();
    const subjToG = new Map(subjDocs.map((s: any) => [String(s._id), String(s.guidanceId)]));
    const subjTitle = new Map(subjDocs.map((s: any) => [String(s._id), s.title]));
    const gIds = [...new Set([...subjToG.values()])];
    const gDocs = await guidances.find({ _id: { $in: gIds as any } }).toArray();
    const gTitle = new Map(gDocs.map((g: any) => [String(g._id), g.title]));

    console.log(`\n=== progress grouped by guidance ===`);
    const byG = new Map<string, { done: number; entries: number }>();
    for (const l of lessons) {
        const g = subjToG.get(String(l.subjectId)) ?? 'UNKNOWN';
        const cur = byG.get(g) ?? { done: 0, entries: 0 };
        cur.done += l.completedResources?.length ?? 0;
        cur.entries += 1;
        byG.set(g, cur);
    }
    for (const [g, v] of byG.entries()) {
        console.log(`  ${gTitle.get(g) ?? g}: ${v.entries} lesson-entries, ${v.done} docs done`);
    }

    await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
