import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CitationError, apiPath, billWebUrl, formatCitation, ordinal, parseCitation } from '../src/citation.js';

test('parses bill citations in common printed forms', () => {
  assert.deepEqual(parseCitation('H.R. 8552, 119th Congress'), { kind: 'bill', congress: 119, billType: 'hr', number: 8552 });
  assert.deepEqual(parseCitation('S. 5 (118th Congress)'), { kind: 'bill', congress: 118, billType: 's', number: 5 });
  assert.deepEqual(parseCitation('119th Congress: H.J.Res. 12'), { kind: 'bill', congress: 119, billType: 'hjres', number: 12 });
  assert.deepEqual(parseCitation('S.Con.Res. 3', 117), { kind: 'bill', congress: 117, billType: 'sconres', number: 3 });
  assert.deepEqual(parseCitation('hr 1', 119), { kind: 'bill', congress: 119, billType: 'hr', number: 1 });
  assert.deepEqual(parseCitation('H. Res. 24', 119), { kind: 'bill', congress: 119, billType: 'hres', number: 24 });
});

test('parses public and private law citations', () => {
  for (const c of ['Public Law 119-149', 'Pub. L. 119-149', 'Pub. L. No. 119-149', 'P.L. 119-149', 'PL 119–149']) {
    assert.deepEqual(parseCitation(c), { kind: 'law', congress: 119, lawType: 'pub', number: 149 }, c);
  }
  assert.deepEqual(parseCitation('Private Law 117-1'), { kind: 'law', congress: 117, lawType: 'priv', number: 1 });
});

test('never guesses', () => {
  assert.throws(() => parseCitation('H.R. 8552'), /not its Congress/);
  assert.throws(() => parseCitation('Section 230'), CitationError);
  assert.throws(() => parseCitation('X.Y. 1', 119), CitationError);
  assert.throws(() => parseCitation(''), CitationError);
  assert.throws(() => parseCitation('H.R. 1, 999th Congress'), /out of range/);
});

test('formats URLs and citations', () => {
  assert.equal(ordinal(1), '1st');
  assert.equal(ordinal(112), '112th');
  assert.equal(ordinal(103), '103rd');
  assert.equal(ordinal(121), '121st');
  assert.equal(billWebUrl(119, 'hr', 8552), 'https://www.congress.gov/bill/119th-congress/house-bill/8552');
  assert.equal(billWebUrl(118, 'sjres', 3), 'https://www.congress.gov/bill/118th-congress/senate-joint-resolution/3');
  assert.equal(formatCitation(parseCitation('pl 119-149')), 'Public Law 119-149');
  assert.equal(formatCitation(parseCitation('hjres 12', 119)), 'H.J.Res. 12, 119th Congress');
  assert.equal(apiPath(parseCitation('Pub. L. 119-149')), '/law/119/pub/149');
  assert.equal(apiPath(parseCitation('S. 5', 118)), '/bill/118/s/5');
});
