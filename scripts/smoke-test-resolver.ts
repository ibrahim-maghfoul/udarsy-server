import 'dotenv/config';
import mongoose from 'mongoose';
import express from 'express';
import { DataController } from '../src/controllers/dataController';

const URI = process.env.MONGODB_URI as string;

// Drive the resolveCurriculumPath controller in-process and print the resolved kind +
// chain for a handful of representative URLs. Catches regressions without booting the
// full HTTP stack.
async function callResolver(segments: string[]) {
    return new Promise<any>((resolve) => {
        const req = { query: { p: segments }, userId: null, params: {} } as any;
        const res = {
            status(c: number) { (this as any)._status = c; return this; },
            json(body: any) { resolve({ status: (this as any)._status ?? 200, body }); return this; },
        } as any;
        (DataController as any).resolveCurriculumPath(req, res).catch((e: any) => resolve({ status: 500, body: { error: String(e) } }));
    });
}

async function main() {
    await mongoose.connect(URI);

    const cases: { name: string; segs: string[] }[] = [
        { name: 'Primaire school',                          segs: ['primaire'] },
        { name: 'Primaire/6eme level',                      segs: ['primaire', '6eme-annee'] },
        { name: 'Primaire/6eme/mathematiques (implicit)',   segs: ['primaire', '6eme-annee', 'mathematiques'] },
        { name: 'Primaire/6eme/general (explicit)',         segs: ['primaire', '6eme-annee', 'general'] },
        { name: 'Primaire/6eme/general/mathematiques',      segs: ['primaire', '6eme-annee', 'general', 'mathematiques'] },
        { name: 'Lycee 2eme-bac guidance landing',          segs: ['lycee', '2eme-bac', 'sciences-de-la-vie-et-de-la-terre-svt'] },
        { name: 'Bad school',                               segs: ['nonexistent'] },
        { name: 'Lycee Eco Arabe lesson (user-reported)',   segs: ['lycee', '2eme-bac', 'sciences-economiques', 'arabe', 'الدروس-اللغوية-الدورة-الثانية'] },
        { name: 'Lycee Eco Arabe (no lesson)',              segs: ['lycee', '2eme-bac', 'sciences-economiques', 'arabe'] },
    ];

    for (const c of cases) {
        const out = await callResolver(c.segs);
        const chain = out.body?.chain;
        const chainSummary = chain
            ? Object.entries(chain).map(([k, v]: any) => `${k}="${v.title}"${v.implicit ? ' (implicit)' : ''}`).join(' / ')
            : '(no chain)';
        console.log(`[${out.status}] ${c.name} →`);
        console.log(`   kind=${out.body?.kind ?? '?'}  ${out.body?.error ? 'ERROR: ' + out.body.error : ''}`);
        console.log(`   chain: ${chainSummary}`);
    }

    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
