// Live SoundCloud reads (official API, client-credentials). Nothing from SoundCloud is stored:
// comments, tracklist and waveform are fetched fresh each time a page is opened.
import fs from 'node:fs/promises';
import path from 'node:path';
import { getKV } from './store.mjs';
import { parseTracklist, toBars } from './tracklist.mjs';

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

async function getToken() {
  if (memToken && memToken.exp > Date.now() + 60000) return memToken.value;
  const kv = await getKV('sc-token');
  const saved = await kv.get('token');
  if (saved && saved.exp > Date.now() + 60000) { memToken = saved; return saved.value; }
  const id = process.env.SC_CLIENT_ID, secret = process.env.SC_CLIENT_SECRET;
  if (!id || !secret) throw httpError(500, 'SoundCloud credentials are not set on the server.');
  const r = await fetch('https://secure.soundcloud.com/oauth/token', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(id + ':' + secret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json; charset=utf-8' },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) throw httpError(502, 'Could not sign in to SoundCloud (' + r.status + ').');
  const j = await r.json();
  const tok = { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  memToken = tok; await kv.set('token', tok);
  return tok.value;
}

export function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

async function scGet(urlOrPath) {
  const url = urlOrPath.startsWith('http') ? urlOrPath : API + urlOrPath;
  if (!url.startsWith(API + '/')) throw httpError(502, 'Unexpected SoundCloud address.');
  const token = await getToken();
  let r = await fetch(url, { headers: { Authorization: 'OAuth ' + token, Accept: 'application/json; charset=utf-8' } });
  if (r.status === 401) r = await fetch(url, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json; charset=utf-8' } });
  if (r.status === 404) throw httpError(404, 'SoundCloud could not find that track. Is it public?');
  if (r.status === 429) throw httpError(503, 'SoundCloud is busy. Try again in a minute.');
  if (!r.ok) throw httpError(502, 'SoundCloud returned an error (' + r.status + ').');
  return r.json();
}

async function loadWaveform(track) {
  const w = track.waveform_url;
  if (!w) return null;
  const cands = [w.replace(/\.png(\?.*)?$/, '.json'), w.replace('w1.sndcdn.com', 'wave.sndcdn.com').replace(/\.png(\?.*)?$/, '.json')];
  for (const c of [...new Set(cands)]) {
    try {
      const u = new URL(c);
      if (!u.hostname.endsWith('sndcdn.com')) continue;
      const r = await fetch(u);
      if (!r.ok) continue;
      const j = await r.json();
      const bars = toBars(j.samples);
      if (bars) return bars;
    } catch {}
  }
  return null;
}

export async function loadLive(rawUrl) {
  const url = cleanUrl(rawUrl);
  if (!url) throw httpError(400, 'Please paste a SoundCloud track link (soundcloud.com/...).');
  let track, comments = [];
  if (process.env.SC_MOCK) {
    const mock = JSON.parse(await fs.readFile(path.join(process.cwd(), 'fixtures', 'mock.json'), 'utf8'));
    track = mock.track; comments = mock.comments;
  } else {
    const t = await scGet('/resolve?url=' + encodeURIComponent(url));
    if (!t || t.kind !== 'track') throw httpError(400, 'That link is not a single track.');
    track = t;
    let next = '/tracks/' + t.id + '/comments?limit=200&linked_partitioning=true';
    for (let page = 0; next && page < 5; page++) {
      const j = await scGet(next);
      comments = comments.concat(Array.isArray(j) ? j : (j.collection || []));
      next = Array.isArray(j) ? null : j.next_href;
    }
  }
  const timed = comments.filter((c) => c && c.timestamp != null && c.body);
  const bars = process.env.SC_MOCK ? track.mockBars || null : await loadWaveform(track);
  return {
    url,
    permalink: track.permalink_url || url,
    title: String(track.title || 'Untitled mix').slice(0, 200),
    owner: { id: track.user && track.user.id, name: String((track.user && track.user.username) || 'Uploader').slice(0, 100) },
    duration: Math.round((Number(track.duration) || 0) / 1000),
    songs: parseTracklist(track.description || ''),
    comments: timed.map((c) => ({
      id: String(c.id), t: Math.max(0, Math.round(Number(c.timestamp) / 1000)),
      userId: c.user && c.user.id, name: String((c.user && c.user.username) || 'Listener').slice(0, 100),
      text: String(c.body).slice(0, 1500),
    })).sort((a, b) => a.t - b.t),
    untimed: comments.length - timed.length,
    bars: bars || null,
  };
}
