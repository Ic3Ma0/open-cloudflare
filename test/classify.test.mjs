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
  assert.equal(r.ok, true);
  assert.ok(r.next_steps.every((x) => !/payload|载荷|cfbypass/i.test(x)));
});

test('429 maps to throttled', () => {
  assert.equal(classify({ status: 429, headers: {}, bodyText: '' }).result, 'throttled');
});
