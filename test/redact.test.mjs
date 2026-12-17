import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, REDACTED, redactUrl, redactHeaders,
  summarizeRequest, summarizeResponse, summarizeMeta, classifyError,
} from '../lib/redact.mjs';

test('redactUrl: 去 userinfo、fragment、默认端口；查询值替换、名保留', () => {
  assert.equal(redactUrl('https://user:pass@Example.COM:443/a/b?x=1&y=2#frag'), 'https://example.com/a/b?x=[REDACTED]&y=[REDACTED]');
  assert.equal(redactUrl('https://h/p?a=1&a=2&b=&c'), 'https://h/p?a=[REDACTED]&a=[REDACTED]&b=[REDACTED]&c=[REDACTED]');
  assert.equal(redactUrl('https://h/?%74oken=v'), 'https://h/?token=[REDACTED]');
  assert.equal(redactUrl('https://[::1]:8443/x?a=1'), 'https://[::1]:8443/x?a=[REDACTED]');
  assert.equal(redactUrl('https://h:443/'), 'https://h/');
  assert.equal(redactUrl('https://h/?'), 'https://h/');
  assert.equal(redactUrl('https://h/reset/SECRET?x=1'), 'https://h/reset/SECRET?x=[REDACTED]');
  assert.equal(redactUrl('not a url'), REDACTED);
  assert.equal(redactUrl('ftp://h/x'), REDACTED);
  assert.equal(redactUrl('https://h:99999/'), REDACTED);
  assert.equal(redactUrl(''), REDACTED);
  assert.equal(redactUrl(null), REDACTED);
});

test('redactHeaders: 头名小写、排序、多值合并与白名单归一化', () => {
  const h = redactHeaders({
    'X-Token': 'secret',
    'Content-Type': 'Text/HTML; Charset=UTF-8',
    Accept: 'text/html, application/xhtml+xml;q=0.9, */*;q=0.8',
    'Cache-Control': 'private, max-age=0, no-store, x-foo=bar',
    'Content-Length': '128',
    'Content-Encoding': 'gzip, br',
    Cookie: 'a=b',
    'Bad Header': 'drop',
    'Set-Cookie': 'x=y',
  });
  assert.deepEqual(h, {
    accept: 'text/html, application/xhtml+xml, */*',
    'cache-control': 'private, max-age, no-store',
    'content-encoding': 'gzip, br',
    'content-length': '128',
    'content-type': 'text/html',
    cookie: REDACTED,
    'set-cookie': REDACTED,
    'x-token': REDACTED,
  });
  assert.deepEqual(redactHeaders(null), {});
  assert.deepEqual(redactHeaders([{ name: 'X-A', value: '1' }, { name: 'x-a', value: '2' }, { name: 'Accept', value: ['text/html', 'application/json'] }]), {
    accept: 'text/html, application/json',
    'x-a': REDACTED,
  });
});

test('redactHeaders: 非法或含敏感内容的值整体替换，不拼接原文', () => {
  assert.equal(redactHeaders({ 'Content-Type': 'text' })['content-type'], REDACTED);
  assert.equal(redactHeaders({ 'Content-Type': '*/*' })['content-type'], REDACTED);
  assert.equal(redactHeaders({ 'Content-Type': 'text/html; boundary="a;b"' })['content-type'], 'text/html');
  assert.equal(redactHeaders({ 'Content-Length': '12a' })['content-length'], REDACTED);
  assert.equal(redactHeaders({ 'Content-Length': '-1' })['content-length'], REDACTED);
  assert.equal(redactHeaders({ 'Content-Encoding': 'gzip, snappy' })['content-encoding'], REDACTED);
  assert.equal(redactHeaders({ Accept: 'text/html, bad' })['accept'], REDACTED);
  assert.equal(redactHeaders({ 'Cache-Control': 'x-foo=bar' })['cache-control'], REDACTED);
  assert.equal(redactHeaders({ 'Content-Length': '12, 13' })['content-length'], REDACTED);
});

test('summarizeRequest: 文本按 UTF-8 字节计长，字段只含白名单', () => {
  const q = summarizeRequest({
    method: 'post',
    url: 'https://u:p@h/p?q=secret',
    headers: { 'X-Token': 'abc', 'Content-Type': 'application/json' },
    bodyText: '你好',
  });
  assert.deepEqual(q, {
    schema_version: SCHEMA_VERSION,
    redacted: true,
    method: 'POST',
    url: 'https://h/p?q=[REDACTED]',
    headers: { 'content-type': 'application/json', 'x-token': REDACTED },
    body_present: true,
    body_len: 6,
    body_type: 'text',
  });
  assert.equal(JSON.stringify(q).includes('你好'), false);
  assert.equal(JSON.stringify(q).includes('secret'), false);
  assert.equal(JSON.stringify(q).includes('abc'), false);
  assert.equal(summarizeRequest({ method: 'ge t', url: 'https://h/' }).method, REDACTED);
});

test('summarizeRequest: 二进制、空体与非法 base64', () => {
  const bin = summarizeRequest({ method: 'PUT', url: 'https://h/', bodyB64: 'AP8=' });
  assert.equal(bin.body_len, 2);
  assert.equal(bin.body_type, 'binary');
  assert.equal(bin.body_present, true);
  assert.equal(bin.headers && Object.keys(bin.headers).length, 0);

  const empty = summarizeRequest({ method: 'GET', url: 'https://h/' });
  assert.equal(empty.body_present, false);
  assert.equal(empty.body_len, null);
  assert.equal(empty.body_type, null);
  assert.equal(empty.method, 'GET');

  const emptyText = summarizeRequest({ method: 'POST', url: 'https://h/', bodyText: '' });
  assert.equal(emptyText.body_present, true);
  assert.equal(emptyText.body_len, 0);
  assert.equal(emptyText.body_type, 'text');

  const bad = summarizeRequest({ method: 'POST', url: 'https://h/', bodyB64: '!!!' });
  assert.equal(bad.body_present, true);
  assert.equal(bad.body_type, 'binary');
  assert.equal(bad.body_len, null);
});

test('summarizeRequest: 不修改输入（可冻结）', () => {
  const input = Object.freeze({ method: 'GET', url: 'https://h/', headers: Object.freeze({ A: '1' }) });
  const out = summarizeRequest(input);
  assert.equal(out.url, 'https://h/');
});

test('summarizeResponse: 正常响应与错误分类', () => {
  const r = summarizeResponse({
    status: 200,
    url: 'https://h/x?token=x',
    redirected: false,
    headers: { 'Set-Cookie': 'a=b' },
    bodyLen: 12,
    error: null,
  });
  assert.deepEqual(r, {
    schema_version: SCHEMA_VERSION,
    redacted: true,
    status: 200,
    final_url: 'https://h/x?token=[REDACTED]',
    redirected: false,
    headers: { 'set-cookie': REDACTED },
    body_len: 12,
    error: null,
  });
  assert.equal(summarizeResponse({ status: 0, url: 'https://h/', bodyLen: -1 }).status, null);
  assert.equal(summarizeResponse({ status: 200, url: 'https://h/', bodyLen: -1 }).body_len, null);
  assert.equal(summarizeResponse({ status: 200, url: 'https://h/', redirected: 'false' }).redirected, null);
});

test('classifyError: 只留类别与白名单 code，不保留原文', () => {
  assert.equal(classifyError(null), null);
  assert.equal(classifyError(''), null);
  assert.deepEqual(classifyError('fetch 失败: TimeoutError: timeout'), { category: 'timeout' });
  assert.deepEqual(classifyError({ name: 'AbortError', message: 'aborted' }), { category: 'timeout' });
  assert.deepEqual(classifyError({ code: 'ETIMEDOUT' }), { category: 'timeout', code: 'ETIMEDOUT' });
  assert.deepEqual(classifyError({ message: 'getaddrinfo ENOTFOUND example.com' }), { category: 'dns' });
  assert.deepEqual(classifyError('读取响应体失败: x'), { category: 'body' });
  assert.deepEqual(classifyError('页面返回异常: x'), { category: 'protocol' });
  assert.deepEqual(classifyError({ code: 'WEIRD_CODE', message: 'boom' }), { category: 'unknown' });
  assert.equal(JSON.stringify(classifyError({ code: 'WEIRD_CODE', message: 'boom' })).includes('boom'), false);
  assert.deepEqual(classifyError(42), { category: 'unknown' });
});

test('summarizeMeta: 严格白名单，未知文件/字段丢弃', () => {
  const m = summarizeMeta({
    tool: 'open-cloudflare',
    version: '0.6.1',
    result: 'passed',
    ok: true,
    status: 200,
    elapsed_ms: 3,
    files: { request: 'request.json', response: 'response.json', body: 'body.bin', legacy_extra: 'x.png', extra: '/abs/path' },
    payload: 'secret',
  });
  assert.deepEqual(Object.keys(m), ['schema_version', 'redacted', 'tool', 'version', 'result', 'ok', 'status', 'elapsed_ms', 'files']);
  assert.deepEqual(m.files, { request: 'request.json', response: 'response.json', body: 'body.bin' });
  assert.equal(JSON.stringify(m).includes('secret'), false);
  assert.equal(m.result, 'passed');

  const empty = summarizeMeta({});
  assert.equal(empty.tool, REDACTED);
  assert.equal(empty.version, null);
  assert.equal(empty.result, 'error');
  assert.equal(empty.ok, false);
  assert.equal(empty.status, null);
  assert.equal(empty.elapsed_ms, null);
  assert.deepEqual(empty.files, {});

  const bad = summarizeMeta({
    tool: 'bad tool',
    version: '../x',
    result: 'weird',
    ok: 'true',
    status: 99,
    elapsed_ms: -1,
    files: { request: '/etc/passwd', response: 'response.json' },
  });
  assert.equal(bad.tool, REDACTED);
  assert.equal(bad.version, null);
  assert.equal(bad.result, 'error');
  assert.equal(bad.ok, false);
  assert.equal(bad.status, null);
  assert.equal(bad.elapsed_ms, null);
  assert.deepEqual(bad.files, { response: 'response.json' });
});
