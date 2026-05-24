import 'dotenv/config';
import mongoose from 'mongoose';
import { DataController } from '../src/controllers/dataController';

const URI = process.env.MONGODB_URI as string;

// Drive each sitemap helper in-process and reassemble what the frontend sitemap would
// build. Catches join/encoding regressions without booting the HTTP stack.
async function call(fn: any): Promise<any> {
    return new Promise((resolve) => {
        const req = { query: {}, params: {}, headers: {} } as any;
        const res = {
            status(c: number) { (this as any)._status = c; return this; },
            json(body: any) { resolve(body); return this; },
        } as any;
        fn(req, res).catch((e: any) => resolve({ error: String(e) }));
    });
}

async function main() {
    await mongoose.connect(URI);

    const [schools, levels, guidances, subjects, lessons] = await Promise.all([
        call((DataController as any).getSchools),
        call((DataController as any).getAllLevelsForSitemap),
        call((DataController as any).getAllGuidancesForSitemap),
        call((DataController as any).getAllSubjectsForSitemap),
        call((DataController as any).getAllLessonsForSitemap),
    ]);

    console.log(`schools: ${schools.length}, levels: ${levels.length}, guidances: ${guidances.length}, subjects: ${subjects.length}, lessons: ${lessons.length}`);

    const guidancesByLevel = new Map<string, any[]>();
    for (const g of guidances) {
        const arr = guidancesByLevel.get(String(g.levelId)) ?? [];
        arr.push(g);
        guidancesByLevel.set(String(g.levelId), arr);
    }
    const levelById = new Map(levels.map((l: any) => [String(l._id), l]));
    const guidanceById = new Map(guidances.map((g: any) => [String(g._id), g]));
    const subjectById = new Map(subjects.map((s: any) => [String(s._id), s]));

    function chainPrefix(levelId: string): any {
        const level: any = levelById.get(String(levelId));
        if (!level) return null;
        const siblings = guidancesByLevel.get(String(levelId)) ?? [];
        return { schoolSlug: level.schoolSlug, levelSlug: level.levelSlug, implicit: siblings.length === 1 };
    }
    function subjectPath(s: any): string | null {
        const g: any = guidanceById.get(String(s.guidanceId));
        if (!g) return null;
        const p = chainPrefix(g.levelId);
        if (!p) return null;
        const parts = [p.schoolSlug, p.levelSlug];
        if (!p.implicit) parts.push(g.slug);
        parts.push(s.slug);
        return '/courses/' + parts.join('/');
    }
    function lessonPath(l: any): string | null {
        const s: any = subjectById.get(String(l.subjectId));
        if (!s) return null;
        const sp = subjectPath(s);
        if (!sp) return null;
        return `${sp}/${l.slug}`;
    }

    // Sample one Primaire subject (implicit), one Lycée subject (explicit), and 3 lessons.
    const primaireLevel: any = levels.find((l: any) => l.schoolSlug === 'primaire');
    const lyceeLevel: any = levels.find((l: any) => l.schoolSlug === 'lycee');
    const primSubj = subjects.find((s: any) => {
        const g: any = guidanceById.get(String(s.guidanceId));
        return g && String(g.levelId) === String(primaireLevel?._id);
    });
    const lyceeSubj = subjects.find((s: any) => {
        const g: any = guidanceById.get(String(s.guidanceId));
        return g && String(g.levelId) === String(lyceeLevel?._id);
    });
    const sampleLessons = lessons.slice(0, 3);

    console.log('\nSample subject URLs (joined hierarchically):');
    if (primSubj) console.log('  Primaire (no guidance segment):', subjectPath(primSubj));
    if (lyceeSubj) console.log('  Lycée (guidance segment):', subjectPath(lyceeSubj));
    console.log('\nSample lesson URLs:');
    for (const l of sampleLessons) console.log('  ' + lessonPath(l));

    // Count anything that failed to join
    const orphanedSubjects = subjects.filter((s: any) => !subjectPath(s)).length;
    const orphanedLessons  = lessons.filter((l: any) => !lessonPath(l)).length;
    console.log(`\nOrphans: subjects=${orphanedSubjects}, lessons=${orphanedLessons}`);

    await mongoose.disconnect();
}
main().catch(e => { console.error(e); process.exit(1); });
