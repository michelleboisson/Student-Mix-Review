// Live SoundCloud reads (official API, client-credentials). Nothing from SoundCloud is stored:
// comments, tracklist and waveform are fetched fresh each time a page is opened.
import fs from 'node:fs/promises';
import path from 'node:path';
import { getKV } from './store.mjs';
import { parseTracklist, toBars } from './tracklist.mjs';
import { isProduction, isSndcdnHost } from './security.mjs';
import { log } from './log.mjs';

const API = 'https://api.soundcloud.com';
let memToken = null;

export function cleanUrl(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.toLowerCase();
  if (!['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'on.soundcloud.com'].includes(host)) return null;
  u.hostname = host === 'on.soundcloud.com' ? host : 'soundcloud.com';
  u.hash = '';
  return u.toString();
}

async function getToken(deadline) {
  if (memToken && memToken.exp > Date.now() + 60000) return memToken.value;
  const kv = await getKV('sc-token');
  const saved = await kv.get('token');
  if (saved && saved.exp > Date.now() + 60000) { memToken = saved; return saved.value; }
  const id = process.env.SC_CLIENT_ID, secret = process.env.SC_CLIENT_SECRET;
  if (!id || !secret) throw httpError(500, 'SoundCloud credentials are not set on the server.');
  const r = await sfetch('https://secure.soundcloud.com/oauth/token', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(id + ':' + secret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json; charset=utf-8' },
    body: 'grant_type=client_credentials',
  }, deadline);
  if (!r.ok) throw httpError(502, 'Could not sign in to SoundCloud (' + r.status + ').');
  const j = await asJson(r);
  const tok = { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  memToken = tok; await kv.set('token', tok);
  return tok.value;
}

// expose: whether the message is safe and useful to show visitors (defaults to true for 4xx, false for 5xx).
export function httpError(status, message, expose) { const e = new Error(message); e.status = status; if (expose !== undefined) e.expose = expose; return e; }

let PER_CALL_MS = 4000;      // each SoundCloud request
let TOTAL_BUDGET_MS = 8500;  // one page load (Netlify functions stop at about 10 s)
export function _tuneTimeouts(perCall, total) { PER_CALL_MS = perCall; TOTAL_BUDGET_MS = total; } // tests only
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fetch with a timeout; GET requests get one retry on network errors, timeouts and 5xx answers.
async function sfetch(url, opts, deadline) {
  const isGet = !opts || !opts.method || opts.method === 'GET';
  for (let attempt = 0; ; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining < 400) throw httpError(504, 'SoundCloud took too long to answer. Please try again.', true);
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(Math.min(PER_CALL_MS, remaining)) });
      if (r.status >= 500 && isGet && attempt === 0) { await sleep(250); continue; }
      return r;
    } catch (e) {
      if (e && e.expose !== undefined) throw e;
      if (isGet && attempt === 0) { await sleep(250); continue; }
      throw httpError(504, 'SoundCloud took too long to answer. Please try again.', true);
    }
  }
}

async function asJson(r) {
  try { return await r.json(); } catch { throw httpError(502, 'SoundCloud sent an unexpected answer.', true); }
}

async function scGet(urlOrPath, deadline) {
  const url = urlOrPath.startsWith('http') ? urlOrPath : API + urlOrPath;
  if (!url.startsWith(API + '/')) throw httpError(502, 'Unexpected SoundCloud address.');
  const token = await getToken(deadline);
  let r = await sfetch(url, { headers: { Authorization: 'OAuth ' + token, Accept: 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' } }, deadline);
  if (r.status === 401) r = await sfetch(url, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' } }, deadline);
  if (r.status === 404) throw httpError(404, 'SoundCloud could not find that track. Is it public?');
  if (r.status === 429) throw httpError(503, 'SoundCloud is busy. Try again in a minute.', true);
  if (!r.ok) throw httpError(502, 'SoundCloud returned an error (' + r.status + ').', false);
  return asJson(r);
}

async function loadWaveform(track, deadline) {
  const w = track.waveform_url;
  if (!w) return null;
  const cands = [w.replace(/\.png(\?.*)?$/, '.json'), w.replace('w1.sndcdn.com', 'wave.sndcdn.com').replace(/\.png(\?.*)?$/, '.json')];
  for (const c of [...new Set(cands)]) {
    try {
      const u = new URL(c);
      if (u.protocol !== 'https:' || !isSndcdnHost(u.hostname)) continue;
      const r = await sfetch(u, undefined, deadline);
      if (!r.ok) continue;
      const j = await asJson(r);
      const bars = toBars(j.samples);
      if (bars) return bars;
    } catch (e) {
      log('warn', 'waveform not available', { error: e && e.message });
    }
  }
  return null;
}

// The fake-data switch is for local development only and is ignored on the live site.
let warnedMock = false;
function useMock() {
  if (!process.env.SC_MOCK) return false;
  if (isProduction()) {
    if (!warnedMock) { warnedMock = true; log('error', 'SC_MOCK is set but ignored in production. Remove it from the environment variables.'); }
    return false;
  }
  return true;
}

export async function loadLive(rawUrl) {
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const url = cleanUrl(rawUrl);
  if (!url) throw httpError(400, 'Please paste a SoundCloud track link (soundcloud.com/...).');
  let track, comments = [];
  if (useMock()) {
    const mock = JSON.parse(await fs.readFile(path.join(process.cwd(), 'fixtures', 'mock.json'), 'utf8'));
    track = mock.track; comments = mock.comments;
  } else {
    const t = await scGet('/resolve?url=' + encodeURIComponent(url), deadline);
    if (!t || t.kind !== 'track') throw httpError(400, 'That link is not a single track.');
    track = t;
    let next = '/tracks/' + t.id + '/comments?limit=200&linked_partitioning=true';
    for (let page = 0; next && page < 5; page++) {
      const j = await scGet(next, deadline);
      comments = comments.concat(Array.isArray(j) ? j : (j.collection || []));
      next = Array.isArray(j) ? null : j.next_href;
    }
  }
  const timed = comments.filter((c) => c && c.timestamp != null && c.body);
  const bars = useMock() ? track.mockBars || null : await loadWaveform(track, deadline);
  return {
    url,
    permalink: track.permalink_url || url,
    title: String(track.title || 'Untitled mix').slice(0, 200),
    owner: { id: track.user && track.user.id, name: String((track.user && track.user.username) || 'Uploader').slice(0, 100) },
    duration: Math.round((Number(track.duration) || 0) / 1000),
    songs: parseTracklist(track.description || ''),
    comments: timed.map((c) => ({
      id: String(c.id), t: Math.max(0, Math.round(Number(c.timestamp) / 1000)),
      userId: c.user && c.user.id, handle: String((c.user && c.user.permalink) || '').slice(0, 60), name: String((c.user && c.user.username) || 'Listener').slice(0, 100),
      text: String(c.body).slice(0, 1500),
    })).sort((a, b) => a.t - b.t),
    untimed: comments.length - timed.length,
    bars: bars || null,
  };
}

// A short card for the home page's example journals: one resolve call, no comments or waveform. Nothing is stored.
export async function loadSummary(rawUrl) {
  const deadline = Date.now() + TOTAL_BUDGET_MS;
  const url = cleanUrl(rawUrl);
  if (!url) throw httpError(400, 'Please paste a SoundCloud track link (soundcloud.com/...).');
  let t;
  if (useMock()) t = JSON.parse(await fs.readFile(path.join(process.cwd(), 'fixtures', 'mock.json'), 'utf8')).track;
  else {
    t = await scGet('/resolve?url=' + encodeURIComponent(url), deadline);
    if (!t || t.kind !== 'track') throw httpError(400, 'That link is not a single track.');
  }
  let artwork = null;
  try { const a = new URL(String(t.artwork_url || '')); if (a.protocol === 'https:' && isSndcdnHost(a.hostname)) artwork = a.toString(); } catch { /* no artwork */ }
  return {
    title: String(t.title || 'Untitled mix').slice(0, 200),
    uploader: String((t.user && t.user.username) || 'Uploader').slice(0, 100),
    permalink: t.permalink_url || url,
    duration: Math.round((Number(t.duration) || 0) / 1000),
    songs: parseTracklist(t.description || '').length,
    comments: Number(t.comment_count) || 0,
    artwork,
  };
}
