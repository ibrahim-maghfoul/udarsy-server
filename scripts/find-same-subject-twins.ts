import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;

function generateSlug(title: string): string {
    const stripNonSlug = new RegExp('[^a-z0-9\\u0600-\\u06FF-]', 'g');
    const nfd = title.toLowerCase().normalize('NFD');
    let stripped = '';
    for (const ch of nfd) {
        const cp = ch.codePointAt(0)!;
        if (cp >= 0x0300 && cp <= 0x036F) continue;
        stripped += ch;
    }
    return stripped.replace(/\s+/g, '-').replace(stripNonSlug, '').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'subject';
}

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;
    const lessons = await db.collection('lessons').find({}, { projection: { _id: 1, title: 1, subjectId: 1 } }).toArray();
    const subjects = await db.collection('subjects').find({}, { projection: { _id: 1, title: 1, guidanceId: 1 } }).toArray();
    const guidances = await db.collection('guidances').find({}, { projection: { _id: 1, title: 1 } }).toArray();
    const subjMap = new Map(subjects.map((s: any) => [String(s._id), s]));
    const guidMap = new Map(guidances.map((g: any) => [String(g._id), g.title]));

    const groups = new Map<string, any[]>();
    for (const l of lessons as any[]) {
        const key = String(l.subjectId) + '|' + generateSlug(l.title || '');
        const arr = groups.get(key) || [];
        arr.push(l);
        groups.set(key, arr);
    }
    const twins = [...groups.entries()].filter(([, arr]) => arr.length > 1);
    console.log('Lessons total:', lessons.length);
    console.log('Same-subject twin GROUPS:', twins.length);
    console.log('Individual duplicate lessons inside same subject:', twins.reduce((s, [, a]) => s + a.length, 0));

    console.log('\nAll same-subject twins:');
    for (const [, arr] of twins) {
        const subj: any = subjMap.get(String(arr[0].subjectId));
        const guidTitle = subj ? guidMap.get(String(subj.guidanceId)) : '(unknown)';
        console.log(`  guidance="${guidTitle}"  subject="${subj?.title}"  twins=${arr.length}  title="${arr[0].title}"`);
        for (const l of arr) console.log(`     _id=${l._id}`);
    }
    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
