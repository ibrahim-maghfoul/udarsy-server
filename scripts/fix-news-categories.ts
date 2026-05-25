import 'dotenv/config';
import mongoose from 'mongoose';
import { News } from '../src/models/News';
import { inferCategory } from '../src/utils/categoryInference';

const URI = process.env.MONGODB_URI as string;

async function main() {
    if (!URI) throw new Error('MONGODB_URI not set');
    await mongoose.connect(URI);

    const docs = await News.find({}, { _id: 1, slug: 1, title: 1, category: 1 }).lean();
    console.log(`Scanning ${docs.length} news articles...\n`);

    let changed = 0;
    for (const d of docs as any[]) {
        const next = inferCategory(d.slug || '', d.title || '', d.category || 'General');
        if (next !== d.category) {
            console.log(`  [${d._id}] ${d.category}  →  ${next}    ${d.slug || d.title}`);
            await News.updateOne({ _id: d._id }, { $set: { category: next } });
            changed++;
        }
    }

    console.log(`\nDone. ${changed} record(s) updated.`);
    await mongoose.disconnect();
}

main().catch(err => { console.error(err); process.exit(1); });
