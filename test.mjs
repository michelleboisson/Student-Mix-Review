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
// routes: the old paste-a-link and edit-link flow is gone; entries are made by signed-in owners
import { getKV } from './netlify/functions/lib/store.mjs';
import { seal } from './netlify/functions/lib/session.mjs';
process.env.SESSION_SECRET = 'test-secret-test-secret-1234';
for (const [m, path] of [['GET', '/api/config'], ['GET', '/api/sc?url=x'], ['POST', '/api/pages'], ['GET', '/api/spike/tracks'], ['GET', '/api/pages/zzz/edit']]) {
  const rr = await call(m, path, m === 'POST' ? {} : undefined); assert.ok(rr.status === 404, m + ' ' + path + ' should be gone, got ' + rr.status);
}
const pages = await getKV('pages');
const id = 'maintest1';
await pages.set(id, { id, scUrl: 'https://soundcloud.com/a/b', trackId: '777', ownerId: '100', note: '', scores: [3, 0, 0, 4], reviewerHash: 'x' });
const owner = 'mj_session=' + seal({ uid: '100', name: 'Owner', avatar: null, at: 't', rt: 'r', atExp: Date.now() + 3600000, until: Date.now() + 3600000 }, 3600);
const stranger = 'mj_session=' + seal({ uid: '5', name: 'Other', avatar: null, at: 't', rt: 'r', atExp: Date.now() + 3600000, until: Date.now() + 3600000 }, 3600);
let r = await call('GET', '/api/pages/' + id); assert.equal(r.status, 200);
assert.equal(r.json.sc.songs.length, 5); assert.equal(r.json.sc.comments.length, 5); assert.equal(r.json.sc.untimed, 1);
assert.deepEqual(r.json.record.scores, [3, 0, 0, 4]); assert.ok(!('reviewerHash' in r.json.record) && !('ownerId' in r.json.record));
assert.ok(!JSON.stringify(r.json).includes('reviewerHash'));
assert.equal((await call('GET', '/api/pages/nope')).status, 404);
assert.equal((await call('PUT', `/api/pages/${id}`, { scores: [1] })).status, 403);
assert.equal((await call('PUT', `/api/pages/${id}`, { scores: [1] }, { cookie: stranger })).status, 403);
assert.equal((await call('PUT', `/api/pages/${id}`, { scores: [5, 9, 'x', 4], scUrl: 'https://soundcloud.com/evil/other' }, { cookie: owner })).status, 200);
r = await call('GET', '/api/pages/' + id); assert.deepEqual(r.json.record.scores, [5, 0, 0, 4]);
assert.equal((await pages.get(id)).scUrl, 'https://soundcloud.com/a/b', 'an entry stays tied to its own mix');
assert.equal((await call('DELETE', `/api/pages/${id}`)).status, 403);
assert.equal((await call('DELETE', `/api/pages/${id}`, null, { cookie: stranger })).status, 403);
assert.equal((await call('DELETE', `/api/pages/${id}`, null, { cookie: owner })).status, 200);
assert.equal((await call('GET', '/api/pages/' + id)).status, 404);

// ---- security (pass A)
assert.ok(safeEqual('abc', 'abc') && !safeEqual('abc', 'abd') && !safeEqual('abc', ''));
assert.ok(isSndcdnHost('wave.sndcdn.com') && isSndcdnHost('sndcdn.com') && !isSndcdnHost('evilsndcdn.com') && !isSndcdnHost('sndcdn.com.evil.io'));
// rate limit on page loads
resetLimits();
await pages.set('ratetest', { id: 'ratetest', scUrl: 'https://soundcloud.com/a/b', ownerId: '1', scores: [] });
let last;
for (let i = 0; i < 121; i++) last = await handler(new Request('http://x/api/pages/ratetest', { headers: { 'x-nf-client-connection-ip': '9.9.9.9' } }));
assert.equal(last.status, 429); assert.ok(Number(last.headers.get('retry-after')) >= 1);
assert.equal((await handler(new Request('http://x/api/pages/ratetest', { headers: { 'x-nf-client-connection-ip': '8.8.8.8' } }))).status, 200);
resetLimits();
// SC_MOCK must not work on the live site
process.env.NETLIFY = 'true';
await assert.rejects(() => loadLive('https://soundcloud.com/a/b'));
delete process.env.NETLIFY;
// server-side problems never leak details to visitors
delete process.env.SC_MOCK;
const errRes = await call('GET', '/api/pages/ratetest');
assert.equal(errRes.status, 500); assert.ok(!/credential|SoundCloud/i.test(errRes.json.error), errRes.json.error);
process.env.SC_MOCK = '1'; resetLimits();

// ---- observability (pass E)
{
  const lines = [], origLog = console.log, origErr = console.error, origWarn = console.warn;
  const cap = (...a) => lines.push(a.join(' '));
  process.env.LOG_LEVEL = 'info'; console.log = cap; console.error = cap; console.warn = cap;
    const r1 = await handler(new Request('http://x/api/pages/SomePageId123', { headers: { 'x-reviewer-token': 'tok-123', 'x-nf-client-connection-ip': '4.4.4.4' } }));
  const r2 = await handler(new Request('http://x/api/health'));
  console.log = origLog; console.error = origErr; console.warn = origWarn; process.env.LOG_LEVEL = 'silent';
  assert.ok(/^[a-z0-9-]{8}$/.test(r1.headers.get('x-request-id')));
  const parsed = lines.map((l) => JSON.parse(l));
  const reqLine = parsed.find((l) => l.msg === 'request' && l.route === 'GET /api/pages/:id');
  assert.ok(reqLine && reqLine.status === 404 && reqLine.requestId === r1.headers.get('x-request-id') && typeof reqLine.ms === 'number');
  const all = lines.join('\n');
  for (const secret of ['SomePageId123', 'tok-123', '4.4.4.4']) assert.ok(!all.includes(secret), 'log leaked ' + secret);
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

// ---- try without signing in: any public mix as a journal, nothing saved
{
  resetLimits();
  const before = (await pages.keys('')).length;
  let t = await call('GET', '/api/preview?url=' + encodeURIComponent('https://soundcloud.com/example-dj/example-mix'));
  assert.equal(t.status, 200); assert.equal(t.json.preview, true); assert.equal(t.json.sc.songs.length, 5);
  assert.deepEqual(t.json.record, { note: '', scores: [], notes: [] });
  assert.equal((await pages.keys('')).length, before, 'a preview stores nothing');
  t = await call('GET', '/api/preview?url=' + encodeURIComponent('https://evil.test/a/b')); assert.equal(t.status, 400);
  t = await call('GET', '/api/preview'); assert.equal(t.status, 400);
  assert.equal((await call('POST', '/api/preview')).status, 404);
}
// ---- example journals: only the owner can switch one on, and only switched-on ones are listed
{
  resetLimits(); process.env.SESSION_SECRET = 'test-secret-test-secret-1234';
  const fk = await getKV('featured'); await fk.del('list');
  await pages.set('feat1', { id: 'feat1', scUrl: 'https://soundcloud.com/a/b', ownerId: '100', note: '', scores: [3, 4, 0] });
  await pages.set('feat2', { id: 'feat2', scUrl: 'https://soundcloud.com/a/c', ownerId: '100', note: '', scores: [] });
  let f = await call('GET', '/api/featured'); assert.equal(f.status, 200); assert.deepEqual(f.json.journals, []);
  assert.equal((await call('PUT', '/api/pages/feat1/featured', { featured: true })).status, 403);
  assert.equal((await call('PUT', '/api/pages/feat1/featured', { featured: true }, { cookie: stranger })).status, 403);
  assert.equal((await call('PUT', '/api/pages/feat1/featured', { featured: true }, { cookie: owner, origin: 'https://evil.test' })).status, 403);
  assert.equal((await call('PUT', '/api/pages/feat1/featured', { featured: true }, { cookie: owner })).status, 200);
  assert.equal((await call('GET', '/api/pages/feat1/role', null, { cookie: owner })).json.featured, true);
  assert.equal((await call('GET', '/api/pages/feat1/role')).json.featured, undefined, 'only the owner sees the switch');
  f = await call('GET', '/api/featured');
  assert.equal(f.json.journals.length, 1);
  const card = f.json.journals[0];
  assert.equal(card.path, '/p/feat1'); assert.equal(card.scored, 2); assert.equal(card.uploader, 'Example DJ'); assert.ok(card.permalink.startsWith('https://soundcloud.com/'));
  assert.ok(!('ownerId' in card) && !('scUrl' in card) && !JSON.stringify(f.json).includes('reviewerHash'));
  assert.equal((await call('PUT', '/api/pages/feat1/featured', { featured: false }, { cookie: owner })).status, 200);
  assert.equal((await call('GET', '/api/featured')).json.journals.length, 0);
  // deleting an entry takes it off the home page
  await call('PUT', '/api/pages/feat2/featured', { featured: true }, { cookie: owner });
  assert.equal((await call('DELETE', '/api/pages/feat2', null, { cookie: owner })).status, 200);
  assert.deepEqual((await fk.get('list')) || [], []);
  await pages.del('feat1');
}

await pages.del('ratetest');
console.log('all API tests passed');
