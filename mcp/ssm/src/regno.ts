/**
 * SSM registration numbers.
 *
 * New format (since 2019): 12 digits, YYYY + 2-digit entity type + 6-digit serial, e.g.
 * 202601031998. Old formats: companies "1694093-U" (digits + check letter), businesses
 * "PG0591671-U" or "001234567-X" (optional state prefix + digits + check letter),
 * LLPs "LLP0012345-LGN".
 */
export type EntityKind = 'company' | 'foreign_company' | 'business' | 'llp' | 'unknown';

export interface RegNo {
  /** Canonical form sent to SSM and used for comparison. */
  value: string;
  format: 'new' | 'old';
  kind: EntityKind;
}

const NEW_TYPE: Record<string, EntityKind> = {
  '01': 'company',
  '02': 'foreign_company',
  '03': 'business',
  '04': 'llp',
  '05': 'llp',
  '06': 'llp',
};

/**
 * Parse user input into a canonical registration number, or return undefined when it
 * cannot be one. `allowMasked` accepts the X-masked samples of the SSM Search sandbox.
 */
export function parseRegNo(input: string, opts: { allowMasked?: boolean; maxYear?: number } = {}): RegNo | undefined {
  const d = opts.allowMasked ? '[0-9X]' : '[0-9]';
  const raw = input.toUpperCase().replace(/[\s.]/g, '');
  if (!raw) return undefined;

  // "202601031998(1694093-U)": prefer the new number when both are given.
  const both = new RegExp(`^(${d}{12})\\((.+)\\)$`).exec(raw);
  const s = both?.[1] ?? raw;

  const newM = new RegExp(`^(${d}{4})(${d}{2})(${d}{6})$`).exec(s);
  if (newM) {
    const [, yyyy = '', type = ''] = newM;
    if (!yyyy.includes('X')) {
      const year = Number(yyyy);
      if (year < 1800 || year > (opts.maxYear ?? new Date().getFullYear() + 1)) return undefined;
    }
    return { value: s, format: 'new', kind: NEW_TYPE[type] ?? (type.includes('X') ? 'unknown' : 'unknown') };
  }

  const llp = /^(LLP)(\d{7})-?([A-Z]{3})$/.exec(s);
  if (llp) return { value: `${llp[1]}${llp[2]}-${llp[3]}`, format: 'old', kind: 'llp' };

  // Business: optional 2-3 letter state prefix, 6-9 digits, check letter.
  const biz = new RegExp(`^([A-Z]{2,3})?(${d}{6,9})-?([A-Z])$`).exec(s);
  if (biz) {
    const [, prefix = '', digits = '', check = ''] = biz;
    // Old company numbers are 1-7 digits with no prefix; 9-digit or prefixed numbers are businesses.
    if (!prefix && digits.length <= 7) return { value: `${digits}-${check}`, format: 'old', kind: 'company' };
    return { value: `${prefix}${digits}-${check}`, format: 'old', kind: 'business' };
  }

  const co = new RegExp(`^(${d}{1,7})-?([A-Z])$`).exec(s);
  if (co) return { value: `${co[1]}-${co[2]}`, format: 'old', kind: 'company' };

  return undefined;
}

/** Equality on canonical forms; tolerant of a missing check letter on either side. */
export function sameRegNo(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const norm = (x: string) => x.toUpperCase().replace(/[\s.\-()]/g, '');
  const na = norm(a);
  const nb = norm(b);
  if (na === nb) return true;
  const strip = (x: string) => x.replace(/[A-Z]+$/, '');
  return /[A-Z]$/.test(na) !== /[A-Z]$/.test(nb) && strip(na) === strip(nb) && strip(na).length > 0;
}
