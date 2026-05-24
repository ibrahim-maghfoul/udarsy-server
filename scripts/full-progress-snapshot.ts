import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;
    const users = db.collection('users');
    const subjects = db.collection('subjects');
    const guidances = db.collection('guidances');

    const all = await users.find(
        { 'progress.lessons.0': { $exists: true } },
        { projection: { email: 1, displayName: 1, selectedPath: 1, 'progress.lessons': 1 } }
    ).toArray();

    console.log(`\n=== ${all.length} user(s) with progress ===\n`);

    for (const u of all as any[]) {
        const lessons = u.progress?.lessons || [];
        const totalDone = lessons.reduce((s: number, l: any) => s + (l.completedResources?.length || 0), 0);
        const subjIds = [...new Set(lessons.map((l: any) => l.subjectId).filter(Boolean))];
        const subjDocs = await subjects.find({ _id: { $in: subjIds as any } }, { projection: { _id: 1, title: 1, guidanceId: 1 } } as any).toArray();
        const subjMap = new Map(subjDocs.map((s: any) => [String(s._id), s]));
        const gIds = [...new Set(subjDocs.map((s: any) => String(s.guidanceId)))];
        const gDocs = await guidances.find({ _id: { $in: gIds as any } }, { projection: { _id: 1, title: 1 } } as any).toArray();
        const gMap = new Map(gDocs.map((g: any) => [String(g._id), g.title]));

        console.log(`${u.email}  (${u.displayName})`);
        console.log(`   selectedPath.guidanceId: ${u.selectedPath?.guidanceId || '(none)'}`);
        console.log(`   entries: ${lessons.length}  total done: ${totalDone}`);
        // Group by guidance
        const byGuidance = new Map<string, { done: number; entries: number }>();
        for (const l of lessons) {
            const s: any = subjMap.get(String(l.subjectId));
            const gId = s ? String(s.guidanceId) : '(no-subject)';
            const cur = byGuidance.get(gId) || { done: 0, entries: 0 };
            cur.done += l.completedResources?.length || 0;
            cur.entries += 1;
            byGuidance.set(gId, cur);
        }
        for (const [gId, v] of byGuidance.entries()) {
            console.log(`      ${gMap.get(gId) || gId}: ${v.entries} entries, ${v.done} docs done`);
        }
        console.log('');
    }

    await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
