/**
 * Business-name normalisation and similarity for KYB matching.
 *
 * Only an exact match AFTER normalisation counts as a match. Similarity is used to tell
 * a near miss (send to a human) from a different business (reject); it never approves.
 */

const PHRASES: Array<[RegExp, string]> = [
  [/\bS\s*\/\s*B\b/g, ' SDN BHD '],
  [/\bSENDIRIAN\b/g, ' SDN '],
  [/\bBERHAD\b/g, ' BHD '],
  [/\bPERKONGSIAN LIABILITI TERHAD\b/g, ' PLT '],
  [/\bLIMITED LIABILITY PARTNERSHIP\b/g, ' PLT '],
  [/\bCOMPANY\b/g, ' CO '],
  [/\bCORPORATION\b/g, ' CORP '],
  [/\bINCORPORATED\b/g, ' INC '],
  [/\bLIMITED\b/g, ' LTD '],
  [/\bENTERPRISES?\b|\bENT\b/g, ' ENTERPRISE '],
  [/\bTRDG\b/g, ' TRADING '],
  [/\bINTL\b/g, ' INTERNATIONAL '],
  [/\bMFG\b/g, ' MANUFACTURING '],
  [/\bSVCS?\b/g, ' SERVICES '],
  [/\bTECH\b/g, ' TECHNOLOGY '],
  [/\bTECHNOLOGIES\b/g, ' TECHNOLOGY '],
  [/\bSERVICE\b/g, ' SERVICES '],
  [/\(M\)|\bMSIA\b/g, ' MALAYSIA '],
];

export function normalizeName(name: string): string {
  let s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/['’‘`]/g, '');
  for (const [re, rep] of PHRASES) s = s.replace(re, rep);
  s = s
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Punctuation removal can split "SDN.BHD." into tokens we did not see above.
  return s.replace(/\bSDN BHD\b/g, 'SDN BHD');
}

/** Legal-form suffix tokens: their difference means a different kind of entity. */
const LEGAL_FORMS = ['SDN BHD', 'BHD', 'PLT', 'LTD', 'INC', 'CORP', 'ENTERPRISE'];

export function legalForm(normalized: string): string | undefined {
  return LEGAL_FORMS.find((f) => normalized.endsWith(` ${f}`) || normalized === f);
}

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  const t = s.replace(/ /g, '');
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) ?? 0) + 1);
  }
  return m;
}

/** Sørensen–Dice coefficient on character bigrams (0..1). */
export function dice(a: string, b: string): number {
  if (a === b) return 1;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  let total = 0;
  for (const [g, n] of A) {
    inter += Math.min(n, B.get(g) ?? 0);
    total += n;
  }
  for (const n of B.values()) total += n;
  return total === 0 ? 0 : (2 * inter) / total;
}

/** Order-insensitive similarity of two normalised names (0..1). */
export function nameSimilarity(a: string, b: string): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  const sorted = (s: string) => s.split(' ').sort().join(' ');
  return Math.max(dice(na, nb), dice(sorted(na), sorted(nb)));
}

export type NameVerdict = 'exact' | 'near' | 'mismatch';

export interface NameComparison {
  verdict: NameVerdict;
  similarity: number;
  claimed: string;
  registered: string;
  legalFormDiffers: boolean;
}

export function compareNames(claimed: string, registered: string, reviewThreshold: number): NameComparison {
  const nc = normalizeName(claimed);
  const nr = normalizeName(registered);
  const similarity = Math.round(nameSimilarity(claimed, registered) * 1000) / 1000;
  const fc = legalForm(nc);
  const fr = legalForm(nr);
  const legalFormDiffers = Boolean(fc && fr && fc !== fr);
  // One name containing every word of the other ("Sinar Harapan Sdn Bhd" inside
  // "Sinar Harapan Malaysia Sdn Bhd") is worth a human look even when the score is low.
  const ta = new Set(nc.split(' '));
  const tb = new Set(nr.split(' '));
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  const contained = small.size >= 2 && [...small].every((t) => big.has(t));
  const verdict: NameVerdict = nc === nr ? 'exact' : similarity >= reviewThreshold || contained ? 'near' : 'mismatch';
  return { verdict, similarity, claimed: nc, registered: nr, legalFormDiffers };
}

/** Person names: order-insensitive token match, ignoring honorifics and BIN/BINTI/A/L. */
export function samePerson(a: string, b: string): boolean {
  const tokens = (s: string) =>
    normalizeName(s)
      .split(' ')
      .filter((t) => t && !PERSON_STOP.has(t))
      .sort()
      .join(' ');
  const ta = tokens(a);
  return ta.length > 0 && ta === tokens(b);
}

const PERSON_STOP = new Set([
  'BIN', 'BINTI', 'BTE', 'BT', 'B', 'A', 'L', 'P', 'AL', 'AP', 'SO', 'DO',
  'MR', 'MRS', 'MS', 'MDM', 'DR', 'DATO', 'DATUK', 'DATIN', 'SRI', 'SERI', 'HAJI', 'HJ', 'HAJAH', 'HJH', 'ENCIK', 'EN', 'PUAN', 'PN', 'CIK',
]);
