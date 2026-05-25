// Tawjihnet cross-lists the same article under multiple category pages (Bac / Etudiant
// / 3college-tc-bac). The scraper tags an article by whichever listing it was found on
// first, so e.g. a 1-BAC military lycée admission can end up tagged "College".
//
// This helper re-derives the category from the slug/title when the slug carries a
// strong, unambiguous signal (1bac/2bac → Bac, 3college/brevet → College). For
// everything else it falls back to the scraper's value.

const VALID = new Set(['Bac', 'Etudiant', 'College', 'General']);

export function inferCategory(slug: string, title: string, fallback: string): string {
    const text = `${slug || ''} ${title || ''}`.toLowerCase().replace(/[_/]/g, '-');

    // 1-bac / 2-bac / 1bac / 2bac (with hyphen boundaries) → Bac
    if (/(?:^|-)(?:1|2)-?bac(?:-|$)/.test(text)) return 'Bac';

    // 3-college / 3college / brevet → College
    if (/(?:^|-)(?:3-?college|brevet)(?:-|$)/.test(text)) return 'College';

    return VALID.has(fallback) ? fallback : 'General';
}
