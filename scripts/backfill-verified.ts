/**
 * One-time backfill: grandfather existing users as email-verified.
 *
 * Email verification (the `isVerified` flag) was introduced after the platform
 * already had users. The User schema defaults `isVerified:false`, so every
 * pre-existing account — and every Google account created before the
 * googleLogin fix — is now locked out of gated features (e.g. profile charts)
 * despite never being asked to verify. This grandfathers everyone who existed
 * before a cutoff so they aren't punished for a feature added after they signed up.
 *
 * Usage (from udarsy-backend/):
 *   # dry run — shows how many would change, touches nothing:
 *   npx ts-node scripts/backfill-verified.ts
 *
 *   # apply:
 *   APPLY=1 npx ts-node scripts/backfill-verified.ts
 *
 *   # only grandfather accounts created before a specific date:
 *   APPLY=1 BACKFILL_BEFORE=2026-05-30 npx ts-node scripts/backfill-verified.ts
 *
 * Cutoff: defaults to "now" (grandfather all current users). Anyone who signs
 * up AFTER the script runs still has to verify normally.
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const URI = process.env.MONGODB_URI as string;
const APPLY = process.env.APPLY === '1';
const cutoff = process.env.BACKFILL_BEFORE ? new Date(process.env.BACKFILL_BEFORE) : new Date();

async function main() {
    if (!URI) { console.error('MONGODB_URI not set'); process.exit(1); }
    if (isNaN(cutoff.getTime())) { console.error('BACKFILL_BEFORE is not a valid date'); process.exit(1); }

    await mongoose.connect(URI);
    const users = mongoose.connection.db!.collection('users');

    // Target: not-yet-verified accounts created at/before the cutoff.
    const filter = {
        isVerified: { $ne: true },
        createdAt: { $lte: cutoff },
    };

    const total = await users.countDocuments();
    const toFix = await users.countDocuments(filter);
    console.log(`DB users: ${total}`);
    console.log(`Cutoff (createdAt <=): ${cutoff.toISOString()}`);
    console.log(`Users that would be marked verified: ${toFix}`);

    if (!APPLY) {
        console.log('\nDRY RUN — nothing changed. Re-run with APPLY=1 to apply.');
        await mongoose.disconnect();
        return;
    }

    const result = await users.updateMany(filter, {
        $set: { isVerified: true },
        $unset: { verificationToken: '', verificationTokenExpiry: '' },
    });
    console.log(`\nAPPLIED — matched ${result.matchedCount}, modified ${result.modifiedCount}.`);
    await mongoose.disconnect();
}

main().catch(async (err) => {
    console.error('backfill-verified failed:', err);
    await mongoose.disconnect().catch(() => {});
    process.exit(1);
});
