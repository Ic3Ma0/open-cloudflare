import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify } from '../lib/classify.mjs';

test('Cloudflare challenge header maps to challenged', () => {
  const r = classify({ status: 403, headers: { 'cf-mitigated': 'challenge' }, bodyText: 'Just a moment...' });
  assert.equal(r.result, 'challenged');
  assert.equal(r.ok, false);
});

test('Cloudflare block page maps to blocked without payload suggestions', () => {
  const r = classify({ status: 403, headers: {}, bodyText: 'Sorry, you have been blocked' });
  assert.equal(r.result, 'blocked');
  assert.equal(r.ok, false);
  assert.ok(r.next_steps.every((x) => !/payload|载荷|cfbypass/i.test(x)));
});

test('429 maps to throttled', () => {
  const r = classify({ status: 429, headers: {}, bodyText: '' });
  assert.equal(r.result, 'throttled');
  assert.equal(r.ok, false);
});

test('only passed is ok=true; 5xx and login redirect are not ok', () => {
  assert.equal(classify({ status: 200, headers: {}, bodyText: 'ok' }).ok, true);
  const origin = classify({ status: 502, headers: {}, bodyText: 'bad gateway' });
  assert.equal(origin.result, 'origin_error');
  assert.equal(origin.ok, false);
  const login = classify({
    status: 200,
    headers: {},
    bodyText: '<form><input type="password" name="password"></form>',
    finalUrl: 'https://example.com/login',
    requestUrl: 'https://example.com/admin',
  });
  assert.equal(login.result, 'auth_required');
  assert.equal(login.ok, false);
});
