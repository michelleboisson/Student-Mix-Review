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
  return { id: String(j.id), name: String(j.username || 'SoundCloud user').slice(0, 100), handle: String(j.permalink || '').slice(0, 60), avatar: typeof j.avatar_url === 'string' ? j.avatar_url : null };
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

// Gives back a session whose SoundCloud token is still good, renewing it first if it has (nearly) run out.
// A renewed session must be written back to the cookie by the caller: SoundCloud refresh tokens work only once.
export async function freshSession(s) {
  if (s.atExp && s.atExp - Date.now() > 60000) return { session: s, renewed: false };
  const again = () => httpError(401, 'Your SoundCloud sign-in has expired. Please sign in again.');
  if (!s.rt) throw again();
  let r;
  try {
    r = await fetch('https://secure.soundcloud.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json; charset=utf-8' },
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: process.env.SC_CLIENT_ID || '', client_secret: process.env.SC_CLIENT_SECRET || '', refresh_token: s.rt }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw httpError(504, 'SoundCloud took too long to answer. Please try again.', true);
  }
  if (!r.ok) throw again();
  let j;
  try { j = await r.json(); } catch { throw again(); }
  if (!j || !j.access_token) throw again();
  return { session: { ...s, at: j.access_token, rt: j.refresh_token || null, atExp: Date.now() + (Number(j.expires_in) || 3600) * 1000 }, renewed: true };
}

// The signed-in person's own public tracks. Only what the list needs; nothing is kept.
export async function listMyTracks(token) {
  const r = await call(API + '/me/tracks?limit=50&linked_partitioning=true', undefined, token);
  if (!r.ok) throw httpError(502, 'Could not read your tracks from SoundCloud (' + r.status + ').', true);
  const j = await r.json();
  const rows = Array.isArray(j) ? j : (j && j.collection) || [];
  return rows.filter((t) => t && t.sharing === 'public').map((t) => ({
    id: String(t.id), title: String(t.title || 'Untitled').slice(0, 200), url: t.permalink_url, duration: Math.round((t.duration || 0) / 1000),
    artwork: typeof t.artwork_url === 'string' ? t.artwork_url : null, created: t.created_at || null,
  }));
}

// One track including its description (read live, as the person who owns it).
export async function getMyTrack(token, id) {
  const r = await call(API + '/tracks/' + encodeURIComponent(id), undefined, token);
  if (r.status === 404 || r.status === 403) throw httpError(404, 'SoundCloud could not find that track.');
  if (!r.ok) throw httpError(502, 'SoundCloud returned an error (' + r.status + ').', true);
  const t = await r.json();
  return { id: String(t.id), title: String(t.title || ''), url: t.permalink_url, description: String(t.description == null ? '' : t.description), ownerId: t.user && t.user.id != null ? String(t.user.id) : '' };
}

// Replaces the track description on SoundCloud. Multipart first (as SoundCloud documents it), JSON as a fallback.
export async function setDescription(token, id, description) {
  const url = API + '/tracks/' + encodeURIComponent(id);
  const fd = new FormData(); fd.append('track[description]', description);
  let r = await call(url, { method: 'PUT', body: fd }, token);
  if (r.status === 400 || r.status === 415 || r.status === 422) {
    r = await call(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: { description } }) }, token);
  }
  if (r.status === 401 || r.status === 403) throw httpError(403, 'SoundCloud did not allow that change. Please sign in again.');
  if (!r.ok) throw httpError(502, 'SoundCloud did not accept the new description (' + r.status + ').', true);
  return true;
}
