import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;

async function main() {
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;

    // The twin-lesson case the slug-collision script surfaced: two different lessons,
    // same title, both inside the SAME subject. Walk the full curriculum chain for them.
    const subjectId = '7e6e71de-c127-41ba-b105-3eae1915cad8';

    const subject = await db.collection('subjects').findOne({ _id: subjectId as any });
    const guidance = subject ? await db.collection('guidances').findOne({ _id: (subject as any).guidanceId as any }) : null;
    const level = guidance ? await db.collection('levels').findOne({ _id: (guidance as any).levelId as any }) : null;
    const school = level ? await db.collection('schools').findOne({ _id: (level as any).schoolId as any }) : null;

    const lessons = await db.collection('lessons').find(
        { subjectId: subjectId, title: 'دروس الدورة الأولى' },
        { projection: { _id: 1, title: 1, coursesPdf: 1, videos: 1, exercices: 1, exams: 1, resourses: 1 } }
    ).toArray();

    console.log('\n=== Full curriculum chain for subject ' + subjectId + ' ===');
    console.log('School:   "' + ((school as any)?.title || '(not found)') + '"   id=' + ((school as any)?._id || '?'));
    console.log('Level:    "' + ((level as any)?.title || '(not found)') + '"   id=' + ((level as any)?._id || '?'));
    console.log('Guidance: "' + ((guidance as any)?.title || '(not found)') + '"   id=' + ((guidance as any)?._id || '?'));
    console.log('Subject:  "' + ((subject as any)?.title || '(not found)') + '"   id=' + ((subject as any)?._id || '?'));

    console.log('\n=== Lessons titled "دروس الدورة الأولى" inside that exact subject ===');
    for (const l of lessons as any[]) {
        const totalRes =
            (l.coursesPdf?.length || 0) + (l.videos?.length || 0) +
            (l.exercices?.length || 0) + (l.exams?.length || 0) + (l.resourses?.length || 0);
        console.log(`  _id=${l._id}   title="${l.title}"   resources=${totalRes}`);
    }
    console.log(`\nFound ${lessons.length} lesson(s) with that title in that subject.`);

    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
