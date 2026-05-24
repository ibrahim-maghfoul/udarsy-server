import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;
// The duplicate Education Islamique "التزكية : قرآن كريم" lesson (the one with the
// stray test-contribution file). Keep its older twin 2fc56c3c-7bb9-41ec-9685-aa27b55779c0.
const VICTIM = 'c4c24980-685e-450e-96cb-cd7dcfa7dadd';

async function main() {
    if (!URI) throw new Error('MONGODB_URI is not set');
    await mongoose.connect(URI);
    const db = mongoose.connection.db!;

    const existing = await db.collection('lessons').findOne({ _id: VICTIM as any });
    if (!existing) {
        console.log(`Lesson ${VICTIM} already absent. Nothing to do.`);
        await mongoose.disconnect();
        return;
    }
    console.log(`Deleting lesson "${(existing as any).title}"  _id=${VICTIM}`);

    const delResult = await db.collection('lessons').deleteOne({ _id: VICTIM as any });
    console.log(`Lesson delete: matched=${delResult.deletedCount}`);

    // Strip any user.progress.lessons[] entry that references this lesson so nothing
    // dangles after the delete. Points are not touched.
    const pullResult = await db.collection('users').updateMany(
        { 'progress.lessons.lessonId': VICTIM },
        { $pull: { 'progress.lessons': { lessonId: VICTIM } as any } }
    );
    console.log(`Users updated (progress entries pulled): ${pullResult.modifiedCount}`);

    await mongoose.disconnect();
    console.log('Done.');
}
main().catch(e => { console.error(e); process.exit(1); });
