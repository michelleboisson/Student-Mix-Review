// Reliability tests for the SoundCloud client (fake network, no real calls).
import assert from 'node:assert';
import { loadLive, _tuneTimeouts } from './netlify/functions/lib/soundcloud.mjs';

const keepAlive = setInterval(() => {}, 1000); // AbortSignal.timeout timers do not hold Node open by themselves
delete process.env.SC_MOCK;
process.env.SC_CLIENT_ID = 'id'; process.env.SC_CLIENT_SECRET = 'secret';
const realFetch = globalThis.fetch;
const track = { kind: 'track', id: 1, title: 'T', duration: 60000, permalink_url: 'https://soundcloud.com/u/t', user: { id: 1, username: 'u' }, description: '0:00 A - B' };
const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
let calls;
function fake(handler) { calls = { resolve: 0, comments: 0, token: 0 }; globalThis.fetch = async (u, o) => handler(String(u), o || {}); }
const token = (u) => u.includes('/oauth/token') && (calls.token++, ok({ access_token: 'tok', expires_in: 3600 }));

// 1. one 503 from SoundCloud is retried and the page still loads
fake((u) => token(u) || (u.includes('/resolve') ? (++calls.resolve === 1 ? new Response('x', { status: 503 }) : ok(track)) : ok({ collection: [] })));
let r = await loadLive('https://soundcloud.com/u/t');
assert.equal(r.songs.length, 1); assert.equal(calls.resolve, 2);

// 2. a hanging SoundCloud gives a clear 504 quickly instead of hanging
_tuneTimeouts(150, 600);
fake((u, o) => token(u) || new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('aborted')))));
const t0 = Date.now();
await assert.rejects(() => loadLive('https://soundcloud.com/u/t2'), (e) => e.status === 504 && e.expose === true);
assert.ok(Date.now() - t0 < 1500, 'gave up in time');

// 3. an answer that is not JSON becomes a clean 502, not a crash
_tuneTimeouts(4000, 8500);
fake((u) => token(u) || new Response('<html>oops</html>', { status: 200 }));
await assert.rejects(() => loadLive('https://soundcloud.com/u/t3'), (e) => e.status === 502);

// 4. a missing waveform never breaks the page
fake((u) => token(u) || (u.includes('/resolve') ? ok({ ...track, waveform_url: 'https://w1.sndcdn.com/x_m.png' }) : u.includes('sndcdn') ? new Response('no', { status: 404 }) : ok({ collection: [] })));
r = await loadLive('https://soundcloud.com/u/t4');
assert.equal(r.bars, null);

globalThis.fetch = realFetch;
clearInterval(keepAlive);
console.log('SoundCloud client tests passed');
