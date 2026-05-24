import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;
    const schools   = await db.collection('schools').find({}, { projection: { _id: 1, title: 1 } }).toArray();
    const levels    = await db.collection('levels').find({}, { projection: { _id: 1, title: 1, schoolId: 1 } }).toArray();
    const guidances = await db.collection('guidances').find({}, { projection: { _id: 1, title: 1, levelId: 1 } }).toArray();

    for (const s of schools as any[]) {
        const lvls = (levels as any[]).filter(l => String(l.schoolId) === String(s._id));
        console.log(`\n=== School: "${s.title}"   (${lvls.length} levels) ===`);
        for (const l of lvls) {
            const gs = (guidances as any[]).filter(g => String(g.levelId) === String(l._id));
            const titles = gs.map(g => g.title);
            const allGeneral = gs.length === 1 && /^general$/i.test(titles[0] || '');
            const tag = allGeneral ? '  [single General]' : '';
            console.log(`  Level "${l.title}"  →  ${gs.length} guidance(s): [${titles.join(', ')}]${tag}`);
        }
    }
    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
