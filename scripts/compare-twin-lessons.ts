import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;
const IDS = [
    '2fc56c3c-7bb9-41ec-9685-aa27b55779c0',
    'c4c24980-685e-450e-96cb-cd7dcfa7dadd',
];

async function main() {
    await mongoose.connect(URI);
    const lessons = await mongoose.connection.db!.collection('lessons').find({ _id: { $in: IDS as any } }).toArray();

    for (const l of lessons as any[]) {
        const pdf = l.coursesPdf?.length || 0;
        const vid = l.videos?.length || 0;
        const ex  = l.exercices?.length || 0;
        const exam = l.exams?.length || 0;
        const res = l.resourses?.length || 0;
        console.log('\n=== lesson _id=' + l._id + ' ===');
        console.log(`title:       "${l.title}"`);
        console.log(`subjectId:   ${l.subjectId}`);
        console.log(`createdAt:   ${l.createdAt}`);
        console.log(`coursesPdf:  ${pdf}`);
        console.log(`videos:      ${vid}`);
        console.log(`exercices:   ${ex}`);
        console.log(`exams:       ${exam}`);
        console.log(`resourses:   ${res}`);
        console.log(`TOTAL:       ${pdf + vid + ex + exam + res}`);
        const titles: string[] = [];
        for (const k of ['coursesPdf', 'videos', 'exercices', 'exams', 'resourses']) {
            for (const r of (l[k] || [])) titles.push(`[${k}] ${r.title || '(no title)'} | ${r.url || ''}`);
        }
        console.log('--- resources ---');
        for (const t of titles) console.log('  ' + t);
    }
    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
