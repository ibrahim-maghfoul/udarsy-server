import 'dotenv/config';
import mongoose from 'mongoose';

/**
 * One-time wipe: clears every user's learning progress so the rebuilt
 * progress system starts from a clean slate. Points are intentionally preserved.
 * Run once after deploying the new progress model:  npx tsx scripts/reset-all-progress.ts
 */

const URI = process.env.MONGODB_URI as string;

async function main() {
    if (!URI) throw new Error('MONGODB_URI is not set');
    await mongoose.connect(URI);
    const users = mongoose.connection.db!.collection('users');

    const before = await users.countDocuments({ 'progress.lessons.0': { $exists: true } });

    const result = await users.updateMany({}, {
        $set: {
            'progress.lessons': [],
            'progress.learningTime': 0,
            'progress.documentsOpened': 0,
            'progress.videosWatched': 0,
            'progress.timeSpentHistory': [],
        },
        $unset: {
            'progress.totalLessons': '',
            'progress.completedLessons': '',
            'progress.usageTime': '',
        },
    });

    console.log(`Users with progress before: ${before}`);
    console.log(`Matched: ${result.matchedCount}, modified: ${result.modifiedCount}`);
    console.log('Progress wiped. Points preserved.');

    await mongoose.disconnect();
}

main().catch(e => { console.error(e); process.exit(1); });
