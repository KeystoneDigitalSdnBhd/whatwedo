import { type SsmClient, clean, list, unwrap } from './client.js';
import type { Config } from './config.js';
import { SsmApiError, SsmInputError } from './errors.js';
import { type NameComparison, compareNames, samePerson } from './match.js';
import { type EntityKind, parseRegNo, sameRegNo } from './regno.js';

export type Decision = 'VERIFIED' | 'REVIEW' | 'REJECTED';
type CheckResult = 'pass' | 'review' | 'fail';

export interface Check {
  check: string;
  result: CheckResult;
  detail: string;
}

/** What the register says. Person names are kept for matching only and never returned. */
export interface RegistryRecord {
  kind: EntityKind;
  regNo?: string;
  oldRegNo?: string;
  name?: string;
  oldName?: string;
  status?: string;
  type?: string;
  registeredOn?: string;
  lastUpdate?: string;
  terminatedOn?: string;
  people: Array<{ name: string; role?: string }>;
}

export interface VerifyInput {
  regNo: string;
  /** Name the applicant entered at onboarding. */
  claimedName: string;
  /** Other names to hold to the same standard, e.g. the Lazada seller's company name. */
  otherNames?: Array<{ source: string; name: string }>;
  /** Person submitting the application; checked against current officers or owners. */
  representativeName?: string;
  clientRefNo?: string;
}

export interface VerifyResult {
  decision: Decision;
  checks: Check[];
  registry?: Omit<RegistryRecord, 'people'> & { people_on_record: number };
  names?: Array<{ source: string } & NameComparison>;
  env: Config['env'];
  paid_requests: number;
  cached: boolean;
}

/** Status words that mean the entity no longer trades. Matched as whole words. */
const INACTIVE = /\b(DISSOLVED|STRUCK|STRIKE|WOUND|WINDING|LIQUIDAT\w*|TERMINAT\w*|CEASED|EXPIRED|REVOKED|BUBAR\w*|DIBUBAR\w*|TAMAT|DIBATAL\w*|DIGULUNG\w*|PENGGULUNGAN)\b/;

export class Verifier {
  private readonly cache = new Map<string, { at: number; record: RegistryRecord | null }>();

  constructor(
    private readonly client: SsmClient,
    private readonly config: Config,
    private readonly now: () => number = Date.now,
  ) {}

  async verify(input: VerifyInput): Promise<VerifyResult> {
    const checks: Check[] = [];
    const parsed = parseRegNo(input.regNo, { allowMasked: this.config.env === 'dev' });
    const base = { env: this.config.env, cached: false, paid_requests: 0 };
    if (!parsed) {
      checks.push({ check: 'registration_number_format', result: 'fail', detail: `"${input.regNo}" is not a valid SSM registration number.` });
      return { decision: 'REJECTED', checks, ...base };
    }
    checks.push({ check: 'registration_number_format', result: 'pass', detail: `${parsed.value} (${parsed.format} format, ${parsed.kind})` });

    const before = this.client.requestCount;
    const { record, cached } = await this.lookup(parsed.value, parsed.kind, input.clientRefNo);
    const paid = this.client.requestCount - before;
    const out = { ...base, cached, paid_requests: paid };

    if (!record) {
      checks.push({ check: 'on_register', result: 'fail', detail: `No entity with registration number ${parsed.value} on the SSM register.` });
      return { decision: 'REJECTED', checks, ...out };
    }
    const { people, ...publicRecord } = record;
    const registry = { ...publicRecord, people_on_record: people.length };

    // 1. The number on the register must be the number given. SSM may return only one of
    // the two formats; that is a contradiction only when the same format comes back different.
    const sameFormat = parsed.format === 'new' ? record.regNo : record.oldRegNo;
    if (sameRegNo(record.regNo, parsed.value) || sameRegNo(record.oldRegNo, parsed.value) || !sameFormat) {
      checks.push({ check: 'on_register', result: 'pass', detail: `Found ${[record.regNo, record.oldRegNo].filter(Boolean).join(' / ') || parsed.value}.` });
    } else {
      checks.push({
        check: 'on_register',
        result: 'review',
        detail: `SSM returned ${record.regNo ?? '?'} / ${record.oldRegNo ?? '?'}, which does not match ${parsed.value} exactly.`,
      });
    }

    // 2. Status.
    const status = (record.status ?? '').toUpperCase().trim();
    if (!status) {
      checks.push({ check: 'status', result: 'review', detail: 'SSM returned no status.' });
    } else if (record.terminatedOn) {
      checks.push({ check: 'status', result: 'fail', detail: `Terminated on ${record.terminatedOn} (status "${record.status}").` });
    } else if (this.config.activeStatuses.includes(status)) {
      checks.push({ check: 'status', result: 'pass', detail: `Active ("${record.status}").` });
    } else if (INACTIVE.test(status)) {
      checks.push({ check: 'status', result: 'fail', detail: `Not active ("${record.status}").` });
    } else {
      checks.push({ check: 'status', result: 'review', detail: `Unrecognised status "${record.status}"; add it to SSM_ACTIVE_STATUSES if it means active.` });
    }

    // 3. Names. Every supplied name is held to the same standard.
    const names: VerifyResult['names'] = [];
    const supplied = [{ source: 'claimed', name: input.claimedName }, ...(input.otherNames ?? [])].filter((n) => n.name.trim());
    if (!record.name) {
      checks.push({ check: 'name', result: 'review', detail: 'SSM returned no registered name.' });
    } else {
      for (const n of supplied) {
        const cmp = compareNames(n.name, record.name, this.config.nameReviewThreshold);
        names.push({ source: n.source, ...cmp });
        if (cmp.verdict === 'exact') {
          checks.push({ check: `name:${n.source}`, result: 'pass', detail: 'Matches the registered name.' });
          continue;
        }
        if (record.oldName && compareNames(n.name, record.oldName, this.config.nameReviewThreshold).verdict === 'exact') {
          checks.push({ check: `name:${n.source}`, result: 'review', detail: `Matches the FORMER name "${record.oldName}", not the current "${record.name}".` });
          continue;
        }
        const why = cmp.legalFormDiffers ? ' The legal form differs (for example Sdn Bhd vs Bhd).' : '';
        checks.push({
          check: `name:${n.source}`,
          result: cmp.verdict === 'near' ? 'review' : 'fail',
          detail: `"${n.name}" vs registered "${record.name}": similarity ${cmp.similarity}.${why}`,
        });
      }
    }

    // 4. Representative must be a current officer (company) or owner (business).
    if (input.representativeName?.trim()) {
      const match = people.find((p) => samePerson(p.name, input.representativeName ?? ''));
      checks.push(
        match
          ? { check: 'representative', result: 'pass', detail: `Listed on the register${match.role ? ` (role ${match.role})` : ''}.` }
          : {
              check: 'representative',
              result: 'review',
              detail: `Not found among ${people.length} current officers/owners. Ask for a letter of authority or a board resolution.`,
            },
      );
    }

    const decision: Decision = checks.some((c) => c.result === 'fail')
      ? 'REJECTED'
      : checks.some((c) => c.result === 'review')
        ? 'REVIEW'
        : 'VERIFIED';
    return { decision, checks, registry, names, ...out };
  }

  async searchByName(name: string, page = 1, clientRefNo?: string) {
    const payload = await this.client.post('/get-search-entity', { name, page: String(page) }, clientRefNo);
    const res = unwrap<{ errorMsg?: string; searchEntity?: { currentPage?: string; nextPage?: string; data?: unknown } }>(payload, 'getSearchEntity');
    const data = Array.isArray(res.searchEntity?.data) ? (res.searchEntity?.data as Array<Record<string, unknown>>) : [];
    return {
      page: res.searchEntity?.currentPage,
      next_page: clean(res.searchEntity?.nextPage),
      results: data.map((d) => ({
        name: clean(d.companyName),
        reg_no: clean(d.companyNo),
        old_reg_no: clean(d.oldCompanyNo),
        entity_type: clean(d.entityType),
      })),
    };
  }

  private async lookup(regNo: string, kind: EntityKind, ref?: string): Promise<{ record: RegistryRecord | null; cached: boolean }> {
    const hit = this.cache.get(regNo);
    if (hit && this.now() - hit.at < this.config.cacheTtlMs) return { record: hit.record, cached: true };

    let resolved = kind;
    if (resolved === 'unknown' || resolved === 'llp' || resolved === 'foreign_company') {
      resolved = await this.kindFromSearch(regNo, ref);
    }
    let record: RegistryRecord | null = null;
    if (resolved === 'company' || resolved === 'foreign_company') record = await this.companyProfile(regNo, ref);
    else if (resolved === 'business') record = await this.businessProfile(regNo, ref);
    else if (resolved === 'llp') record = await this.llpFromSearch(regNo, ref);

    if (this.config.cacheTtlMs > 0) this.cache.set(regNo, { at: this.now(), record });
    return { record, cached: false };
  }

  private async searchByRegNo(regNo: string, ref?: string) {
    const payload = await this.client.post('/get-search-entity', { regNo }, ref);
    const res = unwrap<{ errorMsg?: string; searchEntity?: { data?: unknown } }>(payload, 'getSearchEntity');
    const data = Array.isArray(res.searchEntity?.data) ? (res.searchEntity?.data as Array<Record<string, unknown>>) : [];
    return data.filter((d) => sameRegNo(clean(d.companyNo), regNo) || sameRegNo(clean(d.oldCompanyNo), regNo));
  }

  private async kindFromSearch(regNo: string, ref?: string): Promise<EntityKind> {
    const hits = await this.searchByRegNo(regNo, ref);
    const t = (clean(hits[0]?.entityType) ?? '').toUpperCase();
    if (!hits.length) return 'unknown';
    if (/LLP|PLT|PERKONGSIAN/.test(t)) return 'llp';
    if (/BUSINESS|PERNIAGAAN|ROB/.test(t)) return 'business';
    return 'company';
  }

  private async companyProfile(regNo: string, ref?: string): Promise<RegistryRecord | null> {
    const payload = await this.client.post('/get-company-profile-document', { regNo }, ref);
    let res: Record<string, unknown>;
    try {
      res = unwrap<Record<string, unknown>>(payload, 'getCompProfile');
    } catch (err) {
      if (err instanceof SsmApiError) return null;
      throw err;
    }
    const info = res.rocCompanyInfo as Record<string, unknown> | undefined;
    if (!clean(info?.companyName) && !clean(info?.companyNo)) return null;
    const officers = list<Record<string, unknown>>(res.rocCompanyOfficerListInfo, 'rocCompanyOfficerInfos');
    // companyNo may be the new 12-digit number or the old number without its check letter.
    const no = clean(info?.companyNo);
    const check = clean(info?.checkDigit);
    const isNew = Boolean(no && /^[0-9X]{12}$/.test(no));
    return {
      kind: 'company',
      regNo: isNew ? no : undefined,
      oldRegNo: !isNew && no ? (check ? `${no}-${check}` : no) : undefined,
      name: clean(info?.companyName),
      oldName: clean(info?.companyOldName),
      status: clean(info?.companyStatus) ?? clean(info?.statusOfCompany),
      type: clean(info?.companyType),
      registeredOn: clean(info?.incorpDate) ?? clean(info?.registrationDate),
      lastUpdate: clean(info?.lastUpdateDate) ?? clean(info?.latestDocUpdateDate),
      people: officers
        .filter((o) => !clean(o.resignDate))
        .map((o) => ({ name: clean(o.name) ?? '', role: clean(o.designationCode) }))
        .filter((p) => p.name),
    };
  }

  private async businessProfile(regNo: string, ref?: string): Promise<RegistryRecord | null> {
    const payload = await this.client.post('/get-bizprofile-document', { regNo }, ref);
    let res: Record<string, unknown>;
    try {
      res = unwrap<Record<string, unknown>>(payload, 'getBizProfile');
    } catch (err) {
      if (err instanceof SsmApiError) return null;
      throw err;
    }
    const info = res.robBusinessInfo as Record<string, unknown> | undefined;
    if (!clean(info?.registrationName) && !clean(info?.registrationNo)) return null;
    const owners = list<Record<string, unknown>>(res.robOwnershipListInfo, 'robOwnerShipInfos');
    const check = clean(info?.checkDigit);
    const no = clean(info?.registrationNo);
    return {
      kind: 'business',
      regNo: no,
      oldRegNo: no && check && !/^\d{12}$/.test(no) ? `${no}-${check}` : undefined,
      name: clean(info?.registrationName),
      status: clean(info?.status),
      type: clean(info?.nameType),
      registeredOn: clean(info?.registrationDate),
      lastUpdate: clean(info?.ammendmentDate),
      terminatedOn: clean(info?.terminationDate),
      people: owners.map((o) => ({ name: clean(o.ownerName) ?? '', role: 'owner' })).filter((p) => p.name),
    };
  }

  /** LLP profile needs a different identifier; until that is wired, LLPs go to review. */
  private async llpFromSearch(regNo: string, ref?: string): Promise<RegistryRecord | null> {
    const hits = await this.searchByRegNo(regNo, ref);
    const h = hits[0];
    if (!h) return null;
    return {
      kind: 'llp',
      regNo: clean(h.companyNo),
      oldRegNo: clean(h.oldCompanyNo),
      name: clean(h.companyName),
      status: undefined,
      people: [],
    };
  }
}

export function assertNonEmpty(v: string, field: string): void {
  if (!v.trim()) throw new SsmInputError(`${field} is required`);
}
