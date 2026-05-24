import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;
    const users = db.collection('users');
    const subjects = db.collection('subjects');
    const lessons = db.collection('lessons');

    const u = await users.find(
        { 'progress.lessons.0': { $exists: true } },
        { projection: { email: 1, displayName: 1, selectedPath: 1, 'progress.lessons': 1 } }
    ).toArray();

    console.log(`\n${u.length} user(s) have progress\n`);

    for (const user of u as any[]) {
        console.log('=== ' + user.email + ' ===');
        console.log('selectedPath.guidanceId =', user.selectedPath?.guidanceId || '(none)');
        const entries = user.progress?.lessons || [];
        for (const e of entries) {
            const lesson = await lessons.findOne({ _id: e.lessonId as any }, { projection: { title: 1, subjectId: 1 } });
            const subj = e.subjectId ? await subjects.findOne({ _id: e.subjectId as any }, { projection: { title: 1, guidanceId: 1 } }) : null;
            console.log({
                lessonId: e.lessonId,
                lessonExists: !!lesson,
                lessonTitle: (lesson as any)?.title?.slice(0, 40),
                lesson_actualSubjectId: (lesson as any)?.subjectId,
                stored_subjectId: e.subjectId,
                stored_guidanceId: e.guidanceId,
                subject_actualGuidanceId: (subj as any)?.guidanceId,
                completed: e.completedResources?.length || 0,
                totalResourcesCount: e.totalResourcesCount,
            });
        }
        console.log('');
    }
    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
