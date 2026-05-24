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
    const guidances = await mongoose.connection.db!.collection('guidances').find({}, { projection: { _id: 1, title: 1, guidanceId: 1 } }).toArray();
    const bySlug = new Map<string, any[]>();
    for (const s of guidances as any[]) {
        const slug = generateSlug(s.title || '');
        const arr = bySlug.get(slug) || [];
        arr.push(s);
        bySlug.set(slug, arr);
    }
    const collisions = [...bySlug.entries()].filter(([, ss]) => ss.length > 1);
    console.log(`Total guidances: ${guidances.length}`);
    console.log(`Unique slugs:   ${bySlug.size}`);
    console.log(`Collisions:     ${collisions.length}`);
    console.log('\nTop 10 colliding guidance slugs:');
    for (const [slug, ss] of collisions.slice(0, 10)) {
        console.log(`  "${slug}"  (${ss.length} guidances)`);
        for (const s of ss.slice(0, 4)) console.log(`     _id=${s._id}  guidance=${s.guidanceId}  title="${s.title}"`);
    }
    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
