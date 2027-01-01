/** Bill types as Congress.gov's API names them. */
export const BILL_TYPES = ['hr', 's', 'hjres', 'sjres', 'hconres', 'sconres', 'hres', 'sres'] as const;
export type BillType = (typeof BILL_TYPES)[number];

export const LAW_TYPES = ['pub', 'priv'] as const;
export type LawType = (typeof LAW_TYPES)[number];

/** Path segment Congress.gov uses on its web pages, e.g. /bill/119th-congress/house-bill/8552. */
const WEB_SLUG: Record<BillType, string> = {
  hr: 'house-bill',
  s: 'senate-bill',
  hjres: 'house-joint-resolution',
  sjres: 'senate-joint-resolution',
  hconres: 'house-concurrent-resolution',
  sconres: 'senate-concurrent-resolution',
  hres: 'house-resolution',
  sres: 'senate-resolution',
};

/** Conventional printed form, e.g. "H.R. 8552". */
const PRINTED: Record<BillType, string> = {
  hr: 'H.R.',
  s: 'S.',
  hjres: 'H.J.Res.',
  sjres: 'S.J.Res.',
  hconres: 'H.Con.Res.',
  sconres: 'S.Con.Res.',
  hres: 'H.Res.',
  sres: 'S.Res.',
};

export type Citation =
  | { kind: 'bill'; congress: number; billType: BillType; number: number }
  | { kind: 'law'; congress: number; lawType: LawType; number: number };

export class CitationError extends Error {
  override readonly name = 'CitationError';
}

export const CITATION_EXAMPLES = [
  'H.R. 8552, 119th Congress',
  'S. 5 (118th Congress)',
  'H.J.Res. 12',
  'Public Law 119-149',
  'Pub. L. 119-149',
  'P.L. 118-5',
  'Private Law 117-1',
];

/** First Congress the API covers bills for is the 93rd; laws start later. Allow 1-200 and let the API decide. */
function congressNo(n: number): number {
  if (!Number.isInteger(n) || n < 1 || n > 200) throw new CitationError(`Congress number ${n} is out of range`);
  return n;
}

export function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`;
}

/**
 * Parses a US federal bill or law citation. A bill needs a congress, either in the text
 * ("119th Congress") or as defaultCongress. Never guesses: unparseable input throws.
 */
export function parseCitation(input: string, defaultCongress?: number): Citation {
  const text = input.trim().replace(/[‐-―]/g, '-');
  if (!text || text.length > 120) throw new CitationError('Citation must be 1 to 120 characters');

  const law = /^(?:(pub(?:lic)?|priv(?:ate)?)\.?\s*l(?:aw)?\.?|(p)\.?\s*l\.?)\s*(?:no\.?\s*)?(\d{1,3})\s*-\s*(\d{1,4})$/i.exec(text);
  if (law) {
    const word = (law[1] ?? law[2] ?? '').toLowerCase();
    const lawType: LawType = word.startsWith('priv') ? 'priv' : 'pub';
    return { kind: 'law', congress: congressNo(Number(law[3])), lawType, number: Number(law[4]) };
  }

  let congress = defaultCongress;
  let rest = text;
  const c = /[\s,;(]*\(?\s*(\d{1,3})(?:st|nd|rd|th)\s+congress\s*\)?\s*$/i.exec(rest) ?? /^\s*(\d{1,3})(?:st|nd|rd|th)\s+congress[\s,;:]*/i.exec(rest);
  if (c) {
    congress = Number(c[1]);
    rest = rest.slice(0, c.index) + rest.slice(c.index + c[0].length);
  }
  const compact = rest.toLowerCase().replace(/[.\s]/g, '');
  const bill = /^(hr|s|hjres|sjres|hconres|sconres|hres|sres)(?:no)?(\d{1,5})$/.exec(compact);
  if (!bill) {
    throw new CitationError(`Could not read "${input}" as a bill or law citation. Examples: ${CITATION_EXAMPLES.join('; ')}`);
  }
  if (congress === undefined) {
    throw new CitationError(`"${input}" names a bill but not its Congress. Add e.g. "119th Congress" or pass congress.`);
  }
  return { kind: 'bill', congress: congressNo(congress), billType: bill[1] as BillType, number: Number(bill[2]) };
}

export function billWebUrl(congress: number, billType: BillType, number: number): string {
  return `https://www.congress.gov/bill/${ordinal(congress)}-congress/${WEB_SLUG[billType]}/${number}`;
}

export function formatCitation(c: Citation): string {
  if (c.kind === 'law') return `${c.lawType === 'pub' ? 'Public' : 'Private'} Law ${c.congress}-${c.number}`;
  return `${PRINTED[c.billType]} ${c.number}, ${ordinal(c.congress)} Congress`;
}

export function apiPath(c: Citation): string {
  return c.kind === 'law' ? `/law/${c.congress}/${c.lawType}/${c.number}` : `/bill/${c.congress}/${c.billType}/${c.number}`;
}

export function isBillType(v: string): v is BillType {
  return (BILL_TYPES as readonly string[]).includes(v);
}
