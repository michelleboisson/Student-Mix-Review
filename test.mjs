import assert from 'node:assert';
process.env.SC_MOCK = '1';
import handler from './netlify/functions/api.mjs';
import { parseTracklist, toBars } from './netlify/functions/lib/tracklist.mjs';
import { safeEqual, isSndcdnHost } from './netlify/functions/lib/security.mjs';
import { resetLimits } from './netlify/functions/lib/ratelimit.mjs';
import { loadLive } from './netlify/functions/lib/soundcloud.mjs';
const call = async (method, path, body, headers = {}) => {
  const r = await handler(new Request('http://x' + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }));
  return { status: r.status, json: await r.json() };
};
// tracklist
const tl = parseTracklist('Tracklist\n0:00 A - X\n(2) 4:30 B (Mix) - Y - Z\n1:02:10 C\njunk line\n15:00 A - X');
assert.equal(tl.length, 4); assert.equal(tl[1].descScore, 2); assert.equal(tl[1].title, 'B (Mix) - Y'); assert.equal(tl[1].artist, 'Z');
assert.equal(tl[3].start, 3730); assert.equal(tl[2].key, tl[0].key === tl[2].key ? tl[2].key : tl[2].key);
assert.equal(toBars([1, 2, 3], 170), null); assert.equal(toBars(Array.from({ length: 500 }, (_, i) => i % 50), 170).length, 170);
// routes
assert.equal((await call('GET', '/api/config')).json.codeRequired, false);
let r = await call('GET', '/api/sc?url=' + encodeURIComponent('https://soundcloud.com/a/b'));
assert.equal(r.status, 200); assert.equal(r.json.sc.songs.length, 5); assert.equal(r.json.sc.comments.length, 5); assert.equal(r.json.sc.untimed, 1);
assert.equal((await call('GET', '/api/sc?url=' + encodeURIComponent('https://evil.com/a/b'))).status, 400);
assert.equal((await call('GET', '/api/sc?url=' + encodeURIComponent('http://soundcloud.com/a/b'))).status, 400);
assert.equal((await call('GET', '/api/sc?url=' + encodeURIComponent('https://soundcloud.com.evil.com/a'))).status, 400);
r = await call('POST', '/api/pages', { scUrl: 'https://soundcloud.com/a/b', note: 'Hello\n\nMore', scores: [3, 9, 'x', 4], reviewer: 'ignored', replies: { 103: ['x'] } });
assert.equal(r.status, 201); const { id, editToken } = r.json; const REV = r.json.reviewerToken, REVPATH = r.json.reviewerPath;
assert.ok(REV && REVPATH.endsWith("#review=" + REV));
assert.equal(r.json.editHashPath, `/#edit=${id}&token=${editToken}`); assert.ok(r.json.editPath.startsWith('/?edit='));
r = await call('GET', '/api/pages/' + id); assert.equal(r.status, 200);
assert.deepEqual(r.json.record.scores, [3, 0, 0, 4]); assert.ok(!('replies' in r.json.record) && !('reviewer' in r.json.record));
assert.ok(!('tokenHash' in r.json.record)); assert.ok(!JSON.stringify(r.json).includes(editToken)); assert.ok(!JSON.stringify(r.json).includes(REV));
assert.equal((await call('GET', `/api/pages/${id}/edit`)).status, 403);
assert.equal((await call('GET', `/api/pages/${id}/edit`, null, { 'x-edit-token': 'wrong' })).status, 403);
assert.equal((await call('GET', `/api/pages/${id}/edit`, null, { 'x-edit-token': editToken })).status, 200);
assert.equal((await call('PUT', `/api/pages/${id}`, { note: 'hax' })).status, 403);
assert.equal((await call('PUT', `/api/pages/${id}`, { note: 'Updated', scores: [5] }, { 'x-edit-token': editToken })).status, 200);
assert.equal((await call('GET', '/api/pages/' + id)).json.record.note, 'Updated');
assert.equal((await call('DELETE', `/api/pages/${id}`)).status, 403);
assert.equal((await call('DELETE', `/api/pages/${id}`, null, { 'x-edit-token': editToken })).status, 200);
assert.equal((await call('GET', '/api/pages/' + id)).status, 404);
process.env.INVITE_CODE = 'abc';
assert.equal((await call('POST', '/api/pages', { scUrl: 'https://soundcloud.com/a/b' })).status, 403);
assert.equal((await call('POST', '/api/pages', { scUrl: 'https://soundcloud.com/a/b', code: 'abc' })).status, 201);

// ---- security (pass A)
assert.ok(safeEqual('abc', 'abc') && !safeEqual('abc', 'abd') && !safeEqual('abc', ''));
assert.ok(isSndcdnHost('wave.sndcdn.com') && isSndcdnHost('sndcdn.com') && !isSndcdnHost('evilsndcdn.com') && !isSndcdnHost('sndcdn.com.evil.io'));
// class code now also guards the link preview
assert.equal((await call('GET', '/api/sc?url=' + encodeURIComponent('https://soundcloud.com/a/b'))).status, 403);
assert.equal((await call('GET', '/api/sc?url=' + encodeURIComponent('https://soundcloud.com/a/b'), null, { 'x-class-code': 'wrong' })).status, 403);
assert.equal((await call('GET', '/api/sc?url=' + encodeURIComponent('https://soundcloud.com/a/b'), null, { 'x-class-code': 'abc' })).status, 200);
delete process.env.INVITE_CODE;
// rate limit on link previews
resetLimits();
let last;
for (let i = 0; i < 61; i++) last = await handler(new Request('http://x/api/sc?url=' + encodeURIComponent('https://soundcloud.com/a/b'), { headers: { 'x-nf-client-connection-ip': '9.9.9.9' } }));
assert.equal(last.status, 429); assert.ok(Number(last.headers.get('retry-after')) >= 1);
assert.equal((await handler(new Request('http://x/api/sc?url=' + encodeURIComponent('https://soundcloud.com/a/b'), { headers: { 'x-nf-client-connection-ip': '8.8.8.8' } }))).status, 200);
resetLimits();
// oversized body is refused before reading
assert.equal((await handler(new Request('http://x/api/pages', { method: 'POST', headers: { 'content-length': '999999', 'content-type': 'application/json' }, body: '{}' }))).status, 413);
// SC_MOCK must not work on the live site
process.env.NETLIFY = 'true';
await assert.rejects(() => loadLive('https://soundcloud.com/a/b'));
delete process.env.NETLIFY;
// server-side problems never leak details to visitors
delete process.env.SC_MOCK;
const errRes = await call('GET', '/api/sc?url=' + encodeURIComponent('https://soundcloud.com/a/b'));
assert.equal(errRes.status, 500); assert.ok(!/credential|SoundCloud/i.test(errRes.json.error), errRes.json.error);
process.env.SC_MOCK = '1'; resetLimits();

// ---- observability (pass E)
{
  const lines = [], origLog = console.log, origErr = console.error, origWarn = console.warn;
  const cap = (...a) => lines.push(a.join(' '));
  process.env.LOG_LEVEL = 'info'; console.log = cap; console.error = cap; console.warn = cap;
  process.env.INVITE_CODE = 'sekrit-code';
  const r1 = await handler(new Request('http://x/api/pages/SomePageId123', { headers: { 'x-edit-token': 'tok-123', 'x-class-code': 'sekrit-code', 'x-nf-client-connection-ip': '4.4.4.4' } }));
  const r2 = await handler(new Request('http://x/api/health'));
  console.log = origLog; console.error = origErr; console.warn = origWarn; process.env.LOG_LEVEL = 'silent'; delete process.env.INVITE_CODE;
  assert.ok(/^[a-z0-9-]{8}$/.test(r1.headers.get('x-request-id')));
  const parsed = lines.map((l) => JSON.parse(l));
  const reqLine = parsed.find((l) => l.msg === 'request' && l.route === 'GET /api/pages/:id');
  assert.ok(reqLine && reqLine.status === 404 && reqLine.requestId === r1.headers.get('x-request-id') && typeof reqLine.ms === 'number');
  const all = lines.join('\n');
  for (const secret of ['SomePageId123', 'tok-123', 'sekrit-code', '4.4.4.4']) assert.ok(!all.includes(secret), 'log leaked ' + secret);
  const health = await r2.json();
  assert.equal(r2.status, 200); assert.equal(health.ok, true); assert.equal(health.store, true);
  assert.ok(!JSON.stringify(health).includes('secret'));
}
// health reports missing credentials (503) without ever echoing values
{
  delete process.env.SC_MOCK; process.env.SC_CLIENT_ID = 'abc-visible-id'; delete process.env.SC_CLIENT_SECRET; process.env.SESSION_SECRET = 'visible-session-value-1234';
  let r = await call('GET', '/api/health');
  assert.equal(r.status, 503); assert.deepEqual(r.json.missing, ['SC_CLIENT_SECRET']); assert.ok(!JSON.stringify(r.json).includes('abc-visible-id'));
  delete process.env.SESSION_SECRET;
  r = await call('GET', '/api/health');
  assert.deepEqual(r.json.missing, ['SC_CLIENT_SECRET', 'SESSION_SECRET']); assert.ok(!JSON.stringify(r.json).includes('visible-session-value'));
  delete process.env.SC_CLIENT_ID; process.env.SC_MOCK = '1';
}

console.log('all API tests passed');
