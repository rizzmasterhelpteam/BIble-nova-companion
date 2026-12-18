import fs from 'node:fs';
import path from 'node:path';
import type { ScriptureReference } from '../../shared/types.js';

interface RawScriptureBook {
  name: string;
  aliases: string[];
  chapters: Record<string, Record<string, string>>;
}

interface RawScriptureData {
  translation: {
    id: string;
    name: string;
    abbreviation: string;
    license: string;
  };
  books: RawScriptureBook[];
}

export interface ScriptureTranslationInfo {
  id: 'WEB';
  name: string;
  abbreviation: string;
  license: string;
}

export interface ScriptureSearchResult extends ScriptureReference {
  score: number;
}

function resolveScriptureDataPath(): string {
  const candidates = [
    path.resolve(process.cwd(), 'server/data/scripture/web-scripture.json'),
    ...(typeof import.meta.dirname === 'string'
      ? [path.resolve(import.meta.dirname, '../data/scripture/web-scripture.json')]
      : []),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

const DATA_PATH = resolveScriptureDataPath();
const scriptureData: RawScriptureData = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));

const bookIndex = new Map<string, RawScriptureBook>();
for (const book of scriptureData.books) {
  bookIndex.set(normalizeKey(book.name), book);
  for (const alias of book.aliases) {
    bookIndex.set(normalizeKey(alias), book);
  }
}

function normalizeKey(input: string): string {
  return input.trim().toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ');
}

export function getAvailableTranslations(): ScriptureTranslationInfo[] {
  return [
    {
      id: 'WEB',
      name: scriptureData.translation.name,
      abbreviation: scriptureData.translation.abbreviation,
      license: scriptureData.translation.license,
    },
  ];
}

export function parseReferenceString(raw: string): {
  bookQuery: string;
  chapter: number;
  verseStart?: number;
  verseEnd?: number;
} | null {
  const cleaned = raw.trim().replace(/[–—]/g, '-');
  // Matches: "1 Corinthians 13:4-7", "Psalm 23:1", "Romans 8", "John 3:16"
  const match = cleaned.match(/^((?:[1-3]\s*)?[A-Za-z][A-Za-z\s]*?)\s+(\d+)(?::(\d+)(?:-(\d+))?)?$/);
  if (!match) return null;

  const bookQuery = match[1].trim();
  const chapter = Number.parseInt(match[2], 10);
  const verseStart = match[3] ? Number.parseInt(match[3], 10) : undefined;
  const verseEnd = match[4] ? Number.parseInt(match[4], 10) : verseStart;

  if (!Number.isFinite(chapter) || chapter <= 0) return null;
  if (verseStart !== undefined && (!Number.isFinite(verseStart) || verseStart <= 0)) return null;
  if (verseEnd !== undefined && verseStart !== undefined && verseEnd < verseStart) return null;

  return { bookQuery, chapter, verseStart, verseEnd };
}

export function findBook(nameOrAlias: string): RawScriptureBook | undefined {
  return bookIndex.get(normalizeKey(nameOrAlias));
}

export function getPassageContext(bookName: string, chapter: number, verseStart: number, verseEnd?: number): string[] {
  const book = findBook(bookName);
  if (!book) return [];
  const chapObj = book.chapters[String(chapter)];
  if (!chapObj) return [];
  const end = verseEnd ?? verseStart;
  const verseNums = Object.keys(chapObj)
    .map((n) => Number.parseInt(n, 10))
    .sort((a, b) => a - b);

  return verseNums
    .filter((n) => n >= verseStart - 1 && n <= end + 1)
    .map((n) => `${chapter}:${n} ${chapObj[String(n)]}`);
}

export function lookupPassage(referenceQuery: string): ScriptureReference | null {
  const parsed = parseReferenceString(referenceQuery);
  if (!parsed) return null;

  const book = findBook(parsed.bookQuery);
  if (!book) return null;

  const chapObj = book.chapters[String(parsed.chapter)];
  if (!chapObj) return null;

  const availableVerses = Object.keys(chapObj)
    .map((v) => Number.parseInt(v, 10))
    .sort((a, b) => a - b);

  if (availableVerses.length === 0) return null;

  if (parsed.verseStart === undefined) {
    // Whole bundled chapter excerpt
    const combined = availableVerses.map((v) => chapObj[String(v)]).join(' ');
    const startV = availableVerses[0];
    const endV = availableVerses[availableVerses.length - 1];
    const label =
      startV === endV
        ? `${book.name} ${parsed.chapter}:${startV}`
        : `${book.name} ${parsed.chapter}:${startV}-${endV}`;
    return {
      reference: label,
      book: book.name,
      chapter: parsed.chapter,
      verseStart: startV,
      verseEnd: endV,
      text: combined,
      translation: 'World English Bible (WEB)',
      isExactQuote: true,
      validated: true,
      context: availableVerses.map((v) => `${parsed.chapter}:${v} ${chapObj[String(v)]}`),
    };
  }

  const start = parsed.verseStart;
  const end = parsed.verseEnd ?? start;
  const matchedVerses: string[] = [];
  for (let v = start; v <= end; v++) {
    const verseText = chapObj[String(v)];
    if (!verseText) {
      // Every requested verse in an exact quote range must exist in our canonical WEB store
      return null;
    }
    matchedVerses.push(verseText);
  }

  const canonicalRef =
    start === end
      ? `${book.name} ${parsed.chapter}:${start}`
      : `${book.name} ${parsed.chapter}:${start}-${end}`;

  return {
    reference: canonicalRef,
    book: book.name,
    chapter: parsed.chapter,
    verseStart: start,
    verseEnd: end,
    text: matchedVerses.join(' '),
    translation: 'World English Bible (WEB)',
    isExactQuote: true,
    validated: true,
    context: getPassageContext(book.name, parsed.chapter, start, end),
  };
}

export function searchScripture(keywordQuery: string, limit = 6): ScriptureSearchResult[] {
  const terms = keywordQuery
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  if (terms.length === 0) return [];

  const results: ScriptureSearchResult[] = [];

  for (const book of scriptureData.books) {
    for (const [chapterKey, verses] of Object.entries(book.chapters)) {
      const chapterNum = Number.parseInt(chapterKey, 10);
      for (const [verseKey, text] of Object.entries(verses)) {
        const verseNum = Number.parseInt(verseKey, 10);
        const haystack = `${book.name} ${chapterKey}:${verseKey} ${text}`.toLowerCase();
        let score = 0;
        for (const term of terms) {
          if (haystack.includes(term)) {
            score += text.toLowerCase().includes(term) ? 2 : 1;
          }
        }
        if (score > 0) {
          results.push({
            reference: `${book.name} ${chapterNum}:${verseNum}`,
            book: book.name,
            chapter: chapterNum,
            verseStart: verseNum,
            verseEnd: verseNum,
            text,
            translation: 'World English Bible (WEB)',
            isExactQuote: true,
            validated: true,
            context: getPassageContext(book.name, chapterNum, verseNum),
            score,
          });
        }
      }
    }
  }

  return results.sort((a, b) => b.score - a.score).slice(0, Math.max(1, limit));
}

export function validateScriptureReferences(
  candidates: Array<{ reference?: string; text?: string; isExactQuote?: boolean }>
): ScriptureReference[] {
  const seen = new Set<string>();
  const validated: ScriptureReference[] = [];

  for (const item of candidates) {
    const rawRef = (item.reference || '').trim();
    if (!rawRef) continue;

    const exact = lookupPassage(rawRef);
    if (exact) {
      if (!seen.has(exact.reference)) {
        seen.add(exact.reference);
        validated.push(exact);
      }
      continue;
    }

    // Never present unverified text as an exact Bible quotation — mark clearly as paraphrase
    const parsed = parseReferenceString(rawRef);
    if (parsed && findBook(parsed.bookQuery)) {
      const canonical = findBook(parsed.bookQuery)!.name;
      const refLabel = parsed.verseStart
        ? `${canonical} ${parsed.chapter}:${parsed.verseStart}${parsed.verseEnd && parsed.verseEnd !== parsed.verseStart ? `-${parsed.verseEnd}` : ''}`
        : `${canonical} ${parsed.chapter}`;
      if (!seen.has(refLabel)) {
        seen.add(refLabel);
        validated.push({
          reference: refLabel,
          book: canonical,
          chapter: parsed.chapter,
          verseStart: parsed.verseStart,
          verseEnd: parsed.verseEnd,
          text:
            (item.text || '').trim() ||
            'Paraphrase note: this passage is not in the bundled local text; read it in your Bible for the exact wording.',
          translation: 'Paraphrase / Study Note',
          isExactQuote: false,
          validated: false,
        });
      }
    }
  }

  return validated;
}

export function listSamplePassages(): ScriptureReference[] {
  const refs = [
    'Psalm 23:1-3',
    'Philippians 4:6-7',
    'Proverbs 3:5-6',
    'Romans 8:28',
    'Matthew 11:28-30',
    'Isaiah 41:10',
    'Psalm 119:105',
    '1 Corinthians 13:4-7',
  ];
  return refs.map((r) => lookupPassage(r)).filter((x): x is ScriptureReference => x !== null);
}
