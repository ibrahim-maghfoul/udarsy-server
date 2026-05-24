import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;

// browser account's done counts per subject (summed across dup entries, since all match the filter)
const browserProgress: Record<string, number> = {
    '0069d339-b074-4939-a4c7-95ee6a28630b': 12 + 5, // Anglais / Sciences Expérimentales
    'f8514492-70ae-4e75-b10a-8d21f80be094': 5 + 3,  // Arabe / SVT
    '3257bf9f-4e8b-4ae1-ae17-a313507cf2cd': 2,      // Arabe / General
    '72dfb3a6-40a2-4c58-a7e5-23307e18b7ff': 2,      // Maths BIOF / Mécaniques
    '084a5fba-10a5-41ef-8dc9-f13c6ffce2a4': 3,      // Education Islamique / General
    'c6578cae-cddc-49d7-8aea-a48996bf5537': 1,      // Arabe / Sciences Physiques
    'a470e03f-8e4f-46d9-bcd3-1f2aaa6b2167': 1,      // Arabe / Sciences Électriques
};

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
    const subjects = db.collection('subjects');
    const lessons = db.collection('lessons');
    const guidances = db.collection('guidances');

    for (const [sid, done] of Object.entries(browserProgress)) {
        const subj: any = await subjects.findOne({ _id: sid as any });
        if (!subj) { console.log(`subject ${sid} NOT FOUND`); continue; }
        const lessonDocs = await lessons.find({ subjectId: sid }).toArray();
        let total = 0;
        for (const l of lessonDocs as any[]) {
            total += (l.coursesPdf?.length || 0) + (l.videos?.length || 0) + (l.exercices?.length || 0) + (l.exams?.length || 0) + (l.resourses?.length || 0);
        }
        const g: any = await guidances.findOne({ _id: subj.guidanceId as any });
        const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
        console.log(`\n"${subj.title}"  (${sid})`);
        console.log(`   guidance: "${g?.title}"  -> /courses/${generateSlug(g?.title || '')}`);
        console.log(`   lessons in subject: ${lessonDocs.length}, total resources: ${total}`);
        console.log(`   browser done: ${done}  =>  CARD SHOULD SHOW ~${pct}%`);
    }

    await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
