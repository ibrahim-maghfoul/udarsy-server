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
    const lessons = await mongoose.connection.db!.collection('lessons').find({}, { projection: { _id: 1, title: 1, subjectId: 1 } }).toArray();

    const bySlug = new Map<string, any[]>();
    for (const l of lessons as any[]) {
        const slug = generateSlug(l.title || '');
        const arr = bySlug.get(slug) || [];
        arr.push(l);
        bySlug.set(slug, arr);
    }

    const collisions = [...bySlug.entries()].filter(([, ls]) => ls.length > 1);
    console.log(`Total lessons: ${lessons.length}`);
    console.log(`Unique slugs:  ${bySlug.size}`);
    console.log(`Collisions:    ${collisions.length}`);
    if (collisions.length) {
        console.log('\nTop 15 colliding slugs:');
        for (const [slug, ls] of collisions.slice(0, 15)) {
            console.log(`  "${slug}"  (${ls.length} lessons)`);
            for (const l of ls.slice(0, 4)) console.log(`     _id=${l._id}  subject=${l.subjectId}  title="${l.title}"`);
        }
    }
    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
