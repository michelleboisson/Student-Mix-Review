// Sign-in tests: session cookie, PKCE, login/callback/me/logout, and the temporary spike comment route.
// SoundCloud is replaced by a fake fetch, so nothing real is called.
import assert from 'node:assert';
process.env.SC_CLIENT_ID = 'cid'; process.env.SC_CLIENT_SECRET = 'csecret'; process.env.SESSION_SECRET = 'test-secret-test-secret-1234';
import handler from './netlify/functions/api.mjs';
import { seal, open, challengeFor, safeNext, sameOrigin } from './netlify/functions/lib/session.mjs';
import { resetLimits } from './netlify/functions/lib/ratelimit.mjs';

// ---- sealed cookie
const sealed = seal({ uid: '1', at: 'secret-token' }, 60);
assert.ok(!sealed.includes('secret-token'));
assert.deepEqual(open(sealed), { uid: '1', at: 'secret-token' });
{ const m = Math.floor(sealed.length / 2); assert.equal(open(sealed.slice(0, m) + (sealed[m] === 'A' ? 'B' : 'A') + sealed.slice(m + 1)), null); }
assert.equal(open('garbage'), null);
assert.equal(open(seal({ a: 1 }, -5)), null);
// ---- PKCE (test vector from RFC 7636)
assert.equal(challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
// ---- no open redirects
assert.equal(safeNext('/p/abc?x=1'), '/p/abc?x=1');
for (const bad of ['//evil.com', 'https://evil.com', '/\\evil.com', '', null, 'javascript:alert(1)', '/a\r\nSet-Cookie: x=1']) assert.equal(safeNext(bad), '/');
assert.ok(sameOrigin(new Request('https://a.test/x', { method: 'POST' })));
assert.ok(sameOrigin(new Request('https://a.test/x', { method: 'POST', headers: { origin: 'https://a.test' } })));
assert.ok(!sameOrigin(new Request('https://a.test/x', { method: 'POST', headers: { origin: 'https://evil.test' } })));

// ---- fake SoundCloud
const calls = [];
const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts = {}) => {
  url = String(url); calls.push({ url, opts });
  if (url.startsWith('https://secure.soundcloud.com/oauth/token')) {
    if (String(opts.body).includes('grant_type=refresh_token')) return refreshReply();
    return reply({ access_token: 'tok123', refresh_token: 'r1', expires_in: 3600 });
  }
  if (url === 'https://api.soundcloud.com/me') return reply({ id: 42, username: 'Jess Here', permalink: 'jess-here', avatar_url: 'https://i1.sndcdn.com/a.jpg' });
  if (url.startsWith('https://api.soundcloud.com/resolve')) return reply({ kind: 'track', id: 777, title: 'Test mix', commentable: true });
  if (url === 'https://api.soundcloud.com/tracks/777/comments') {
    if ((opts.headers || {})['Content-Type'] === 'application/json') return reply({ error: 'bad request' }, 400);
    return reply({ id: 9001, body: 'hi' }, 201);
  }
  if (url === 'https://api.soundcloud.com/me/tracks?limit=50&linked_partitioning=true') return reply({ collection: [{ id: 1, title: 'Pub mix', sharing: 'public', duration: 3600000, permalink_url: 'https://soundcloud.com/a/pub', user: { full_name: 'Private' } }, { id: 2, title: 'Hidden', sharing: 'private', duration: 1000 }] });
  if (url === 'https://api.soundcloud.com/tracks/1' && (!opts.method || opts.method === 'GET')) return reply({ id: 1, title: 'Pub mix', description: descNow, permalink_url: 'https://soundcloud.com/a/pub', user: { id: 42 } });
  if (url === 'https://api.soundcloud.com/tracks/9' && (!opts.method || opts.method === 'GET')) return reply({ id: 9, title: 'Not mine', description: 'x', user: { id: 7 } });
  if (url === 'https://api.soundcloud.com/tracks/1' && opts.method === 'PUT') { descNow = opts.body.get('track[description]'); return reply({ id: 1 }); }
  throw new Error('unexpected fetch ' + url);
};
let descNow = '00:00 Song A - X';
let refreshReply = () => reply({ access_token: 'tok456', refresh_token: 'r2', expires_in: 3600 });
const req = (method, path, headers = {}, body) => new Request('https://app.test' + path, { method, headers, body });
const cookies = (res) => res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

// ---- login starts the SoundCloud flow
let res = await handler(req('GET', '/api/auth/login?next=/spike.html'));
assert.equal(res.status, 302);
const loc = new URL(res.headers.get('location'));
assert.equal(loc.origin + loc.pathname, 'https://secure.soundcloud.com/authorize');
assert.equal(loc.searchParams.get('client_id'), 'cid');
assert.equal(loc.searchParams.get('redirect_uri'), 'https://app.test/api/auth/callback');
assert.equal(loc.searchParams.get('response_type'), 'code');
assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
assert.ok(loc.searchParams.get('code_challenge') && loc.searchParams.get('state'));
const setCookie = res.headers.getSetCookie()[0];
assert.ok(/HttpOnly/.test(setCookie) && /SameSite=Lax/.test(setCookie) && /Secure/.test(setCookie));
const oauthCookie = cookies(res), state = loc.searchParams.get('state');

// ---- callback: wrong state, no cookie, user cancels
res = await handler(req('GET', '/api/auth/callback?code=abc&state=WRONG', { cookie: oauthCookie }));
assert.equal(res.status, 302); assert.ok(res.headers.get('location').endsWith('signin=failed')); assert.ok(!cookies(res).includes('mj_session=tok'));
res = await handler(req('GET', '/api/auth/callback?code=abc&state=' + state));
assert.ok(res.headers.get('location').includes('signin=expired'));
res = await handler(req('GET', '/api/auth/callback?error=access_denied&state=' + state, { cookie: oauthCookie }));
assert.ok(res.headers.get('location').endsWith('signin=cancelled'));

// ---- callback: good
res = await handler(req('GET', '/api/auth/callback?code=abc&state=' + state, { cookie: oauthCookie }));
assert.equal(res.status, 302); assert.equal(res.headers.get('location'), '/spike.html');
const exchange = calls.find((c) => c.url.includes('/oauth/token'));
assert.ok(exchange.opts.body.includes('code_verifier=') && exchange.opts.body.includes('grant_type=authorization_code') && exchange.opts.body.includes('client_secret=csecret'));
const sessionCookie = cookies(res).split('; ').find((c) => c.startsWith('mj_session='));
assert.ok(sessionCookie && !sessionCookie.includes('tok123'));

// ---- who am I
res = await handler(req('GET', '/api/auth/me', { cookie: sessionCookie }));
let j = await res.json();
assert.deepEqual(j.user, { id: '42', name: 'Jess Here', avatar: 'https://i1.sndcdn.com/a.jpg' });
assert.ok(!JSON.stringify(j).includes('tok123'));
assert.equal((await (await handler(req('GET', '/api/auth/me'))).json()).user, null);
assert.equal((await (await handler(req('GET', '/api/auth/me', { cookie: 'mj_session=nonsense' }))).json()).user, null);

// ---- spike comment
const post = (headers, body) => handler(req('POST', '/api/spike/comment', { 'content-type': 'application/json', ...headers }, JSON.stringify(body)));
const good = { trackUrl: 'https://soundcloud.com/a/b', seconds: 12.5, text: 'Nice transition' };
assert.equal((await post({}, good)).status, 401);
assert.equal((await post({ cookie: sessionCookie, origin: 'https://evil.test' }, good)).status, 403);
assert.equal((await post({ cookie: sessionCookie }, { ...good, trackUrl: 'https://evil.com/x' })).status, 400);
assert.equal((await post({ cookie: sessionCookie }, { ...good, text: '   ' })).status, 400);
res = await post({ cookie: sessionCookie }, good);
assert.equal(res.status, 200); j = await res.json();
assert.equal(j.as, 'Jess Here'); assert.equal(j.result.attempt, 'form'); assert.equal(j.result.status, 201); assert.equal(j.result.ok, true);
const formCall = calls.filter((c) => c.url.endsWith('/tracks/777/comments')).pop();
assert.ok(formCall.opts.body.includes('comment%5Btimestamp%5D=12500'));
assert.equal(formCall.opts.headers.Authorization, 'OAuth tok123');

// ---- long reviews: the SoundCloud token is renewed quietly, and the new one goes back into the cookie
const stale = (extra = {}) => 'mj_session=' + seal({ uid: '42', name: 'Jess Here', avatar: null, at: 'old', rt: 'r1', atExp: Date.now() - 1000, until: Date.now() + 3600000, ...extra }, 3600);
const before = calls.length;
res = await post({ cookie: stale() }, good);
assert.equal(res.status, 200); j = await res.json(); assert.equal(j.renewed, true); assert.equal(j.result.status, 201);
const refreshCall = calls.slice(before).find((c) => String(c.opts.body).includes('grant_type=refresh_token'));
assert.ok(refreshCall.opts.body.includes('refresh_token=r1') && refreshCall.opts.body.includes('client_secret=csecret'));
assert.equal(calls.filter((c) => c.url.endsWith('/tracks/777/comments')).pop().opts.headers.Authorization, 'OAuth tok456');
const renewedCookie = res.headers.getSetCookie()[0].split(';')[0];
const renewed = open(renewedCookie.slice('mj_session='.length));
assert.equal(renewed.at, 'tok456'); assert.equal(renewed.rt, 'r2'); assert.ok(renewed.atExp > Date.now() + 3000000); assert.equal(renewed.name, 'Jess Here');
assert.ok(!renewedCookie.includes('tok456') && !renewedCookie.includes('r2;'));
// a token that is still good is not renewed
const n = calls.length;
res = await post({ cookie: renewedCookie }, good); j = await res.json();
assert.equal(j.renewed, false); assert.ok(!calls.slice(n).some((c) => String(c.opts.body).includes('grant_type=refresh_token')));
// cannot renew: no refresh token, or SoundCloud refuses
res = await post({ cookie: stale({ rt: null }) }, good); assert.equal(res.status, 401); assert.ok((await res.json()).error.includes('sign in again'));
const keep = refreshReply; refreshReply = () => reply({ error: 'invalid_grant' }, 400);
res = await post({ cookie: stale() }, good); assert.equal(res.status, 401);
refreshReply = keep;

// ---- my mixes: list, open an entry, edit the description from the entry page (never overwriting a change made on SoundCloud)
const mine = 'mj_session=' + seal({ uid: '42', name: 'Jess Here', avatar: null, at: 'tok', rt: 'r', atExp: Date.now() + 3600000, until: Date.now() + 3600000 }, 3600);
const other = 'mj_session=' + seal({ uid: '7', name: 'Someone', avatar: null, at: 'tok', rt: 'r', atExp: Date.now() + 3600000, until: Date.now() + 3600000 }, 3600);
const send = (method, path, cookie, body, extra = {}) => handler(req(method, path, { cookie, 'content-type': 'application/json', ...extra }, body ? JSON.stringify(body) : undefined));
res = await handler(req('GET', '/api/mixes')); assert.equal(res.status, 401);
res = await send('GET', '/api/mixes', mine); j = await res.json();
assert.equal(res.status, 200); assert.equal(j.tracks.length, 1); assert.equal(j.tracks[0].title, 'Pub mix'); assert.ok(!JSON.stringify(j).includes('Private'));
res = await send('POST', '/api/mixes/9/open', mine); assert.equal(res.status, 403, 'not your track');
res = await send('POST', '/api/mixes/1/open', mine, null, { origin: 'https://evil.test' }); assert.equal(res.status, 403);
res = await send('POST', '/api/mixes/1/open', mine); j = await res.json(); assert.equal(res.status, 200); const entryId = j.id; assert.equal(j.path, '/p/' + entryId);
res = await send('POST', '/api/mixes/1/open', mine); assert.equal((await res.json()).id, entryId, 'same entry every time');
res = await send('GET', '/api/mixes', mine); assert.equal((await res.json()).tracks[0].entry, entryId);
res = await send('GET', `/api/pages/${entryId}/description`, mine); assert.equal((await res.json()).description, '00:00 Song A - X');
res = await send('GET', `/api/pages/${entryId}/description`, other); assert.equal(res.status, 403);
res = await send('GET', `/api/pages/${entryId}/description`, undefined); assert.equal(res.status, 403);
res = await send('PUT', `/api/pages/${entryId}/description`, mine, { before: 'stale', description: 'new' }); assert.equal(res.status, 409); assert.equal(descNow, '00:00 Song A - X');
res = await send('PUT', `/api/pages/${entryId}/description`, mine, { before: '00:00 Song A - X', description: '00:00 Song A - X\n03:10 Song B - Y' }); assert.equal(res.status, 200);
assert.equal(descNow, '00:00 Song A - X\n03:10 Song B - Y');
res = await send('PUT', `/api/pages/${entryId}/description`, mine, { before: 'x', description: 'y' }, { origin: 'https://evil.test' }); assert.equal(res.status, 403);
// the owner can save scores from the entry page without losing anything else
res = await send('PUT', `/api/pages/${entryId}`, mine, { scores: [5, 3], note: '' }); assert.equal(res.status, 200);
res = await send('PUT', `/api/pages/${entryId}`, other, { scores: [1] }); assert.equal(res.status, 403);

// ---- logout clears the cookie, and only for same-site requests
assert.equal((await handler(req('POST', '/api/auth/logout', { origin: 'https://evil.test' }))).status, 403);
res = await handler(req('POST', '/api/auth/logout', { cookie: sessionCookie }));
assert.equal(res.status, 200); assert.ok(/Max-Age=0/.test(res.headers.getSetCookie()[0]));

// ---- login is rate limited
resetLimits();
let last; for (let i = 0; i < 61; i++) last = await handler(req('GET', '/api/auth/login', { 'x-nf-client-connection-ip': '7.7.7.7' }));
assert.equal(last.status, 429);
console.log('sign-in tests passed');
