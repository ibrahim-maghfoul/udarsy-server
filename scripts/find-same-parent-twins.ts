import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;

function slug(title: string): string {
    const stripNonSlug = new RegExp('[^a-z0-9\\u0600-\\u06FF-]', 'g');
    const nfd = (title || '').toLowerCase().normalize('NFD');
    let stripped = '';
    for (const ch of nfd) {
        const cp = ch.codePointAt(0)!;
        if (cp >= 0x0300 && cp <= 0x036F) continue;
        stripped += ch;
    }
    return stripped.replace(/\s+/g, '-').replace(stripNonSlug, '').replace(/-+/g, '-').replace(/^-|-$/g, '') || 'x';
}

function checkTwins<T extends { _id: any; title: string }>(items: T[], parentKey: (i: T) => string, label: string) {
    const groups = new Map<string, T[]>();
    for (const i of items) {
        const k = parentKey(i) + '|' + slug(i.title);
        const arr = groups.get(k) || [];
        arr.push(i);
        groups.set(k, arr);
    }
    const twins = [...groups.values()].filter(arr => arr.length > 1);
    console.log(`\n=== ${label} ===`);
    console.log(`Twin GROUPS (same parent + same title): ${twins.length}`);
    console.log(`Items inside duplicate groups: ${twins.reduce((s, a) => s + a.length, 0)}`);
    for (const arr of twins) {
        console.log(`  title="${arr[0].title}"  count=${arr.length}`);
        for (const i of arr) console.log(`     _id=${i._id}  parent=${parentKey(i)}`);
    }
}

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;
    const lessons = await db.collection('lessons').find({}, { projection: { _id: 1, title: 1, subjectId: 1 } }).toArray();
    const subjects = await db.collection('subjects').find({}, { projection: { _id: 1, title: 1, guidanceId: 1 } }).toArray();
    const guidances = await db.collection('guidances').find({}, { projection: { _id: 1, title: 1, levelId: 1 } }).toArray();
    const levels = await db.collection('levels').find({}, { projection: { _id: 1, title: 1, schoolId: 1 } }).toArray();

    checkTwins(lessons as any[], (l: any) => String(l.subjectId), 'LESSON twins inside the same subject');
    checkTwins(subjects as any[], (s: any) => String(s.guidanceId), 'SUBJECT twins inside the same guidance');
    checkTwins(guidances as any[], (g: any) => String(g.levelId), 'GUIDANCE twins inside the same level');
    checkTwins(levels as any[], (l: any) => String(l.schoolId), 'LEVEL twins inside the same school');

    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
