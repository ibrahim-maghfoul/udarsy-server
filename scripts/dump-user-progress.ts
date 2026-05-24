import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;
const EMAIL = process.env.INSPECT_EMAIL || 'ibrahimkikawi@gmail.com';

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;
    const users = db.collection('users');
    const lessons = db.collection('lessons');
    const subjects = db.collection('subjects');

    const u: any = await users.findOne({ email: EMAIL });
    if (!u) { console.log('no user'); await mongoose.disconnect(); return; }

    const entries = u.progress?.lessons || [];
    console.log(`\n=== ${EMAIL} — ${entries.length} progress entries ===\n`);
    for (const e of entries) {
        // Verify the lessonId actually points to a real lesson, and what its slug + subject is
        const lessonDoc: any = await lessons.findOne({ _id: e.lessonId });
        let subjTitle = '';
        if (lessonDoc) {
            const subj: any = await subjects.findOne({ _id: lessonDoc.subjectId });
            subjTitle = subj?.title || '(no subject)';
        }
        console.log(`lessonId=${e.lessonId}`);
        console.log(`   stored subjectId=${e.subjectId}`);
        console.log(`   actual lesson exists? ${lessonDoc ? 'YES' : 'NO'}`);
        if (lessonDoc) {
            console.log(`   lesson.title="${lessonDoc.title}"`);
            console.log(`   lesson.subjectId=${lessonDoc.subjectId}  ("${subjTitle}")`);
            console.log(`   lesson resources: pdf=${lessonDoc.coursesPdf?.length || 0} videos=${lessonDoc.videos?.length || 0} ex=${lessonDoc.exercices?.length || 0} exams=${lessonDoc.exams?.length || 0} other=${lessonDoc.resourses?.length || 0}`);
        }
        console.log(`   completedResources (${e.completedResources?.length || 0}):`, JSON.stringify(e.completedResources || []).slice(0, 200));
        console.log(`   totalResourcesCount=${e.totalResourcesCount}  lastAccessed=${e.lastAccessed}`);
        console.log('');
    }

    await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
