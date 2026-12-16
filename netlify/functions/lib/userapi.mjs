// SoundCloud calls made as the signed-in person (their own token, never stored).
import { httpError } from './soundcloud.mjs';

const API = 'https://api.soundcloud.com';
const TIMEOUT_MS = 6000;

async function call(url, opts, token) {
  const withAuth = (scheme) => fetch(url, { ...opts, headers: { Accept: 'application/json; charset=utf-8', ...(opts && opts.headers), Authorization: scheme + ' ' + token }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  try {
    let r = await withAuth('OAuth');
    if (r.status === 401) r = await withAuth('Bearer');
    return r;
  } catch {
    throw httpError(504, 'SoundCloud took too long to answer. Please try again.', true);
  }
}

export async function fetchMe(token) {
  const r = await call(API + '/me', undefined, token);
  if (!r.ok) throw httpError(502, 'Could not read your SoundCloud profile (' + r.status + ').', true);
  const j = await r.json();
  return { id: String(j.id), name: String(j.username || 'SoundCloud user').slice(0, 100), avatar: typeof j.avatar_url === 'string' ? j.avatar_url : null };
}

export async function resolveTrack(token, url) {
  const r = await call(API + '/resolve?url=' + encodeURIComponent(url), undefined, token);
  if (r.status === 404) throw httpError(404, 'SoundCloud could not find that track.');
  if (!r.ok) throw httpError(502, 'SoundCloud returned an error (' + r.status + ').', true);
  const t = await r.json();
  if (!t || t.kind !== 'track') throw httpError(400, 'That link is not a single track.');
  return t;
}

// Posts one timestamped comment as the signed-in person. Tries the JSON form first, then the form-encoded one.
// Returns what SoundCloud said so the spike can show it; the real feature will show friendlier messages.
export async function postComment(token, trackId, body, timestampMs) {
  const url = API + '/tracks/' + encodeURIComponent(trackId) + '/comments';
  const attempts = [
    ['json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ comment: { body, timestamp: timestampMs } }) }],
    ['form', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ 'comment[body]': body, 'comment[timestamp]': String(timestampMs) }).toString() }],
  ];
  let last = null;
  for (const [attempt, opts] of attempts) {
    const r = await call(url, opts, token);
    const text = await r.text();
    let comment = null;
    try { comment = JSON.parse(text); } catch { /* not JSON */ }
    last = { attempt, status: r.status, ok: r.ok, comment, raw: text.slice(0, 600) };
    if (r.ok || (r.status !== 400 && r.status !== 415 && r.status !== 422)) break;
  }
  return last;
}
