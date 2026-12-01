import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRegNo, sameRegNo } from '../src/regno.js';

test('new 12-digit numbers and their entity type', () => {
  assert.deepEqual(parseRegNo('202601031998'), { value: '202601031998', format: 'new', kind: 'company' });
  assert.equal(parseRegNo('2026 0303 9774')?.kind, 'business');
  assert.equal(parseRegNo('201904000123')?.kind, 'llp');
  assert.equal(parseRegNo('202601031998 (1694093-U)')?.value, '202601031998');
});

test('old company, business and LLP numbers are canonicalised', () => {
  assert.equal(parseRegNo('1694093-U')?.value, '1694093-U');
  assert.equal(parseRegNo('1694093 u')?.value, '1694093-U');
  assert.equal(parseRegNo('1694093U')?.kind, 'company');
  assert.deepEqual(parseRegNo('pg0591671-u'), { value: 'PG0591671-U', format: 'old', kind: 'business' });
  assert.equal(parseRegNo('001234567-X')?.kind, 'business');
  assert.equal(parseRegNo('LLP0012345-LGN')?.kind, 'llp');
});

test('rejects things that cannot be registration numbers', () => {
  for (const bad of ['', 'abc', '12345678901', '1234567890123', '179901031998', '999901031998', 'Keystone Digital', '1694093-UU']) {
    assert.equal(parseRegNo(bad), undefined, bad);
  }
});

test('masked sandbox samples only when allowed', () => {
  assert.equal(parseRegNo('19931215XXXX'), undefined);
  assert.equal(parseRegNo('19931215XXXX', { allowMasked: true })?.value, '19931215XXXX');
});

test('sameRegNo tolerates formatting and a missing check letter only', () => {
  assert.ok(sameRegNo('1694093-U', '1694093U'));
  assert.ok(sameRegNo('1694093', '1694093-U'));
  assert.ok(!sameRegNo('1694093-U', '1694093-V'));
  assert.ok(!sameRegNo('1694093-U', '1694094-U'));
  assert.ok(!sameRegNo(undefined, '1694093-U'));
});
