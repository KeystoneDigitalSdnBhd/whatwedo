import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_BASE_URL, loadConfig } from '../src/config.js';
import { describeError, CongressHttpError } from '../src/errors.js';
import { VERSION } from '../src/version.js';

test('config defaults and validation', () => {
  const c = loadConfig({});
  assert.equal(c.apiKey, undefined);
  assert.equal(c.baseUrl, DEFAULT_BASE_URL);
  assert.equal(c.cacheTtlMs, 900_000);
  assert.throws(() => loadConfig({ CONGRESS_API_BASE_URL: 'http://example.com' }), /https/);
  assert.throws(() => loadConfig({ CONGRESS_MAX_RETRIES: '99' }), /between/);
  assert.equal(loadConfig({ CONGRESS_API_BASE_URL: 'http://localhost:8080/v3/' }).baseUrl, 'http://localhost:8080/v3');
});

test('errors carry actionable hints', () => {
  assert.match(describeError(new CongressHttpError(403, 'No api_key was supplied.', 'API_KEY_MISSING')), /CONGRESS_API_KEY/);
  assert.match(describeError(new CongressHttpError(429, 'slow down', 'OVER_RATE_LIMIT')), /5,000/);
});

test('version matches package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(VERSION, pkg.version);
});
