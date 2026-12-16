import crypto from 'node:crypto';
import { getKV } from './lib/store.mjs';
import { loadLive, cleanUrl, httpError } from './lib/soundcloud.mjs';
import { sha, safeEqual, clientIp } from './lib/security.mjs';
import { rateLimit } from './lib/ratelimit.mjs';
import { missingEnv, envStatus } from './lib/config.mjs';
import { log, errorFields } from './lib/log.mjs';
import { SESSION_COOKIE, OAUTH_COOKIE, seal, open, readCookie, cookieHeader, getSession, pkcePair, safeNext, sameOrigin } from './lib/session.mjs';
import { fetchMe, resolveTrack, postComment, freshSession, listMyTracks, getMyTrack, setDescription } from './lib/userapi.mjs';

export const config = { path: '/api/*' };
const SESSION_SECONDS = 12 * 60 * 60;

// Checked once per cold start so a missing setting shows up in the function logs straight away.
{
  const missing = missingEnv();
  if (missing.length) log('error', 'missing environment variables', { missing, hint: 'Set them in Netlify: Site configuration, Environment variables' });
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const rid = () => crypto.randomBytes(9).toString('base64url');
const okToken = (record, token) => {
  if (!token || !record || !record.tokenHash) return false;
  const a = Buffer.from(sha(token)), b = Buffer.from(record.tokenHash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const okReviewer = (record, token) => {
  if (!token || !record || !record.reviewerHash) return false;
  const a = Buffer.from(sha(token)), b = Buffer.from(record.reviewerHash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const sharedNotes = (rec) => Object.values(rec.notes || {}).filter((n) => n.shared && n.text).map((n) => ({ name: n.name, text: n.text }));
function sealRenewed(res, session, renewed, url) {
  if (renewed) {
    const left = Math.max(60, Math.floor((session.until - Date.now()) / 1000));
    res.headers.append('set-cookie', cookieHeader(SESSION_COOKIE, seal(session, left), left, (process.env.PUBLIC_ORIGIN || url.origin).startsWith('https:')));
  }
  return res;
}
const cleanText = (v, n) => String(v == null ? '' : v).split('\0').join('').slice(0, n);

// Only what the student typed is saved. Nothing from SoundCloud is stored.
function cleanInput(body) {
  const str = (v, n) => String(v == null ? '' : v).split('\0').join('').slice(0, n);
  const scores = Array.isArray(body.scores) ? body.scores.slice(0, 60).map((s) => { const n = Number(s); return Number.isInteger(n) && n >= 1 && n <= 7 ? n : 0; }) : [];
  return { note: str(body.note, 12000), scores };
}

async function readBody(req) {
  if (Number(req.headers.get('content-length') || 0) > 200000) throw httpError(413, 'That is too much text.');
  const text = await req.text();
  if (text.length > 200000) throw httpError(413, 'That is too much text.');
  try { return JSON.parse(text || '{}'); } catch { throw httpError(400, 'Bad request.'); }
}

function limit(bucket, ip) {
  const wait = rateLimit(bucket, ip);
  if (wait) { const e = httpError(429, 'Too many requests. Please wait a minute and try again.'); e.retryAfter = wait; throw e; }
}

function requireClassCode(given) {
  if (process.env.INVITE_CODE && !safeEqual(given == null ? '' : given, process.env.INVITE_CODE)) throw httpError(403, 'That class code is not right.');
}

// Names a request without ids, tokens or query strings, so logs stay safe to share.
function routeLabel(method, pathname) {
  const parts = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'pages' && parts[1]) parts[1] = ':id';
  return method + ' /api/' + parts.slice(0, 3).join('/');
}

export default async function handler(req, context) {
  const started = Date.now();
  const requestId = crypto.randomUUID().slice(0, 8);
  const res = await handle(req, context, requestId);
  res.headers.set('x-request-id', requestId);
  const level = res.status >= 500 ? 'error' : res.status >= 400 ? 'warn' : 'info';
  log(level, 'request', { requestId, route: routeLabel(req.method, new URL(req.url).pathname), status: res.status, ms: Date.now() - started });
  return res;
}

async function handle(req, context, requestId) {
  try {
    const ip = clientIp(req, context);
    const url = new URL(req.url);
    const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
    const method = req.method;

    if (parts[0] === 'health' && method === 'GET') {
      let store = true;
      try { await getKV('pages'); } catch (e) { store = false; log('error', 'health: storage unavailable', { requestId, ...errorFields(e) }); }
      const missing = missingEnv();
      const ok = store && missing.length === 0;
      return json(ok ? 200 : 503, { ok, store, missing, env: envStatus(), node: process.version });
    }

    // ---- sign in with SoundCloud (the signed-in person's token lives only in a sealed cookie)
    if (parts[0] === 'auth') {
      const origin = process.env.PUBLIC_ORIGIN || url.origin;
      const secure = origin.startsWith('https:');
      const redirectUri = origin + '/api/auth/callback';
      const go = (to, cookies) => {
        const h = new Headers({ location: to, 'cache-control': 'no-store' });
        for (const c of cookies || []) h.append('set-cookie', c);
        return new Response(null, { status: 302, headers: h });
      };

      if (parts[1] === 'login' && method === 'GET') {
        limit('auth', ip);
        if (!process.env.SC_CLIENT_ID) throw httpError(500, 'SoundCloud sign-in is not set up on the server.', false);
        const { verifier, challenge } = pkcePair();
        const state = crypto.randomBytes(16).toString('base64url');
        const next = safeNext(url.searchParams.get('next'));
        const auth = new URL('https://secure.soundcloud.com/authorize');
        auth.search = new URLSearchParams({ client_id: process.env.SC_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state }).toString();
        return go(auth.toString(), [cookieHeader(OAUTH_COOKIE, seal({ state, verifier, next }, 600), 600, secure)]);
      }

      if (parts[1] === 'callback' && method === 'GET') {
        limit('auth', ip);
        const saved = open(readCookie(req, OAUTH_COOKIE) || '');
        const clearOauth = cookieHeader(OAUTH_COOKIE, '', 0, secure);
        if (!saved) return go('/?signin=expired', [clearOauth]);
        const back = (flag) => go(saved.next + (saved.next.includes('?') ? '&' : '?') + 'signin=' + flag, [clearOauth]);
        if (url.searchParams.get('error')) return back('cancelled');
        const code = url.searchParams.get('code') || '';
        if (!code || !safeEqual(url.searchParams.get('state') || '', saved.state)) return back('failed');
        const r = await fetch('https://secure.soundcloud.com/oauth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json; charset=utf-8' },
          body: new URLSearchParams({ grant_type: 'authorization_code', client_id: process.env.SC_CLIENT_ID || '', client_secret: process.env.SC_CLIENT_SECRET || '', redirect_uri: redirectUri, code_verifier: saved.verifier, code }).toString(),
          signal: AbortSignal.timeout(6000),
        });
        if (!r.ok) { log('warn', 'sign-in: token exchange failed', { requestId, status: r.status }); return back('failed'); }
        const tok = await r.json();
        if (!tok || !tok.access_token) return back('failed');
        const me = await fetchMe(tok.access_token);
        // Our sign-in lasts up to 12 hours. The SoundCloud token inside it lasts about an hour and is renewed when needed.
        const ttl = SESSION_SECONDS;
        const data = { uid: me.id, name: me.name, handle: me.handle, avatar: me.avatar, at: tok.access_token, rt: tok.refresh_token || null, atExp: Date.now() + (Number(tok.expires_in) || 3600) * 1000, until: Date.now() + ttl * 1000 };
        log('info', 'signed in', { requestId });
        return go(saved.next, [cookieHeader(SESSION_COOKIE, seal(data, ttl), ttl, secure), clearOauth]);
      }

      if (parts[1] === 'me' && method === 'GET') {
        const s = getSession(req);
        return json(200, { user: s ? { id: s.uid, name: s.name, avatar: s.avatar } : null });
      }

      if (parts[1] === 'logout' && method === 'POST') {
        if (!sameOrigin(req)) throw httpError(403, 'Not allowed.');
        const h = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        h.append('set-cookie', cookieHeader(SESSION_COOKIE, '', 0, secure));
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
      }
      return json(404, { error: 'Not found.' });
    }

    // ---- spike: post one test comment as the signed-in person. Temporary; removed before launch.
    if (parts[0] === 'spike' && parts[1] === 'comment' && method === 'POST') {
      limit('write', ip);
      if (!sameOrigin(req)) throw httpError(403, 'Not allowed.');
      const s = getSession(req);
      if (!s) throw httpError(401, 'Please sign in with SoundCloud first.');
      const body = await readBody(req);
      const trackUrl = cleanUrl(body.trackUrl);
      if (!trackUrl) throw httpError(400, 'Please paste a SoundCloud track link.');
      const text = String(body.text == null ? '' : body.text).split('\0').join('').trim().slice(0, 300);
      if (!text) throw httpError(400, 'Please write a comment.');
      const seconds = Number(body.seconds);
      const ms = Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : 0;
      const { session, renewed } = await freshSession(s);
      const track = await resolveTrack(session.at, trackUrl);
      const result = await postComment(session.at, track.id, text, ms);
      log('info', 'spike comment', { requestId, status: result.status, attempt: result.attempt, renewed });
      const res = json(200, { as: s.name, renewed, track: { id: track.id, title: track.title, comments_enabled: track.commentable }, result });
      if (renewed) {
        const left = Math.max(60, Math.floor((session.until - Date.now()) / 1000));
        res.headers.append('set-cookie', cookieHeader(SESSION_COOKIE, seal(session, left), left, (process.env.PUBLIC_ORIGIN || url.origin).startsWith('https:')));
      }
      return res;
    }

    const pages = await getKV('pages');

    // ---- the signed-in person's own mixes: list them, and open (or create) the entry for one
    if (parts[0] === 'mixes') {
      limit('write', ip);
      const s0 = getSession(req);
      if (!s0) throw httpError(401, 'Please sign in with SoundCloud first.');
      const { session, renewed } = await freshSession(s0);
      const again = (res) => sealRenewed(res, session, renewed, url);
      const map = await getKV('mixmap');
      if (parts.length === 1 && method === 'GET') {
        const tracks = await listMyTracks(session.at);
        const out = await Promise.all(tracks.map(async (t) => ({ ...t, entry: (await map.get(session.uid + '_' + t.id)) || null })));
        return again(json(200, { user: { id: session.uid, name: session.name }, tracks: out.map((t) => ({ ...t, entry: t.entry ? t.entry.id : null })) }));
      }
      if (parts.length === 3 && parts[2] === 'open' && method === 'POST') {
        if (!sameOrigin(req)) throw httpError(403, 'Not allowed.');
        const t = await getMyTrack(session.at, parts[1].slice(0, 40));
        if (t.ownerId !== String(session.uid)) throw httpError(403, 'That is not one of your tracks.');
        const key = session.uid + '_' + t.id;
        let entry = await map.get(key);
        if (!entry || !(await pages.get(entry.id))) {
          const id = rid();
          await pages.set(id, { id, scUrl: t.url, trackId: t.id, ownerId: String(session.uid), note: '', scores: [], tokenHash: sha(crypto.randomBytes(18).toString('base64url')), createdAt: new Date().toISOString() });
          entry = { id };
          await map.set(key, entry);
        }
        return again(json(200, { id: entry.id, path: '/p/' + entry.id }));
      }
      return json(404, { error: 'Not found.' });
    }


    // ---- delete everything this site holds about the signed-in person
    if (parts[0] === 'me' && parts[1] === 'data' && method === 'DELETE') {
      limit('write', ip);
      if (!sameOrigin(req)) throw httpError(403, 'Not allowed.');
      const me = getSession(req);
      if (!me) throw httpError(401, 'Please sign in with SoundCloud first.');
      const uid = String(me.uid), map = await getKV('mixmap');
      let entries = 0, notes = 0;
      for (const k of await map.keys(uid + '_')) {
        const e = await map.get(k);
        if (e && e.id) { await pages.del(e.id); entries++; }
        await map.del(k);
      }
      for (const id of await pages.keys('')) {
        const rec = await pages.get(id);
        if (!rec) continue;
        if (rec.ownerId === uid) { await pages.del(id); entries++; }
        else if (rec.notes && rec.notes[uid]) { const rest = { ...rec.notes }; delete rest[uid]; await pages.set(id, { ...rec, notes: rest }); notes++; }
      }
      log('info', 'user data deleted', { requestId, entries, notes });
      const res = json(200, { ok: true, entries, notes });
      res.headers.append('set-cookie', cookieHeader(SESSION_COOKIE, '', 0, (process.env.PUBLIC_ORIGIN || url.origin).startsWith('https:')));
      return res;
    }

    if (parts[0] === 'config' && method === 'GET') {
      return json(200, { codeRequired: !!process.env.INVITE_CODE });
    }

    if (parts[0] === 'sc' && method === 'GET') {
      requireClassCode(req.headers.get('x-class-code'));
      limit('sc', ip);
      const live = await loadLive(url.searchParams.get('url'));
      return json(200, { sc: live });
    }

    if (parts[0] === 'pages' && parts.length === 1 && method === 'POST') {
      limit('create', ip);
      const body = await readBody(req);
      requireClassCode(body.code);
      const scUrl = cleanUrl(body.scUrl);
      if (!scUrl) throw httpError(400, 'Please paste a SoundCloud track link.');
      await loadLive(scUrl); // makes sure the track can be read before saving
      const id = rid(), token = crypto.randomBytes(18).toString('base64url'), reviewerToken = crypto.randomBytes(18).toString('base64url');
      const me = getSession(req);
      const rec = { id, scUrl, ...cleanInput(body), tokenHash: sha(token), reviewerHash: sha(reviewerToken), createdAt: new Date().toISOString() };
      if (me) rec.ownerId = String(me.uid);
      await pages.set(id, rec);
      // editPath is kept for compatibility; editHashPath keeps the secret in the #hash, which browsers never send to servers
      return json(201, { id, reviewerToken, reviewerPath: '/p/' + id + '#review=' + reviewerToken, editToken: token, viewPath: '/p/' + id, editPath: '/?edit=' + id + '&token=' + token, editHashPath: '/#edit=' + id + '&token=' + token });
    }

    if (parts[0] === 'pages' && parts[1]) {
      const id = parts[1].slice(0, 40);
      limit(method === 'GET' && parts.length === 2 ? 'view' : 'write', ip);
      const rec = await pages.get(id);
      if (!rec) throw httpError(404, 'Page not found.');
      const token = req.headers.get('x-edit-token');
      const publicRec = { note: rec.note, scores: rec.scores, notes: sharedNotes(rec) };
      const session = getSession(req);
      const isOwner = okToken(rec, token) || !!(session && rec.ownerId && String(session.uid) === rec.ownerId);
      const isReviewer = okReviewer(rec, req.headers.get('x-reviewer-token'));
      // Posts SoundCloud comments as the signed-in person. Only the owner (replying) or someone with the reviewer link.
      const needPoster = () => {
        if (!sameOrigin(req)) throw httpError(403, 'Not allowed.');
        if (!isOwner && !isReviewer) throw httpError(403, 'That reviewer link is not valid any more.');
        if (!session) throw httpError(401, 'Please sign in with SoundCloud first.');
        return session;
      };
      const sealAgain = (res, fresh, renewed) => {
        if (renewed) {
          const left = Math.max(60, Math.floor((fresh.until - Date.now()) / 1000));
          res.headers.append('set-cookie', cookieHeader(SESSION_COOKIE, seal(fresh, left), left, (process.env.PUBLIC_ORIGIN || url.origin).startsWith('https:')));
        }
        return res;
      };

      if (parts[2] === 'role' && parts.length === 3 && method === 'GET') {
        const mine = session && isReviewer && rec.notes ? rec.notes[String(session.uid)] : null;
        const out = { user: session ? { id: session.uid, name: session.name, handle: session.handle || '', avatar: session.avatar } : null, role: isOwner ? 'owner' : (isReviewer ? 'reviewer' : null), myNote: mine ? mine.text : '' };
        if (isOwner) out.notes = Object.entries(rec.notes || {}).map(([key, n]) => ({ key, name: n.name, text: n.text, shared: !!n.shared }));
        return json(200, out);
      }
      if (parts[2] === 'description' && parts.length === 3 && (method === 'GET' || method === 'PUT')) {
        limit('write', ip);
        if (!isOwner) throw httpError(403, 'Only the owner of this entry can do that.');
        if (!session) throw httpError(401, 'Please sign in with SoundCloud first.');
        if (method === 'PUT' && !sameOrigin(req)) throw httpError(403, 'Not allowed.');
        const { session: fresh, renewed } = await freshSession(session);
        const trackId = rec.trackId || (await resolveTrack(fresh.at, rec.scUrl)).id;
        const t = await getMyTrack(fresh.at, trackId);
        if (t.ownerId !== String(session.uid)) throw httpError(403, 'That track is not on your SoundCloud account.');
        if (method === 'GET') return sealRenewed(json(200, { description: t.description }), fresh, renewed, url);
        const body = await readBody(req);
        // the description may have been changed on SoundCloud since this page read it: never overwrite that silently
        if (typeof body.before !== 'string' || body.before !== t.description) throw httpError(409, 'The description changed on SoundCloud since you opened this page. Reload to see the latest, then try again.');
        await setDescription(fresh.at, t.id, cleanText(body.description, 5000));
        log('info', 'description updated', { requestId, renewed });
        return sealRenewed(json(200, { ok: true }), fresh, renewed, url);
      }
      if (parts[2] === 'comments' && parts.length === 3 && method === 'POST') {
        limit('write', ip);
        const me = needPoster();
        const body = await readBody(req);
        let text = cleanText(body.text, 1000).trim();
        if (!text) throw httpError(400, 'Please write a comment.');
        // SoundCloud links a mention only when it uses the person's profile handle (the part after soundcloud.com/), never the display name
        const reply = cleanText(body.replyTo, 80).trim();
        if (reply && !/^[A-Za-z0-9_-]{1,60}$/.test(reply)) throw httpError(400, 'That reply could not be linked to the person. Please post it as a normal comment.');
        if (reply) text = '@' + reply + ' ' + text;
        const seconds = Number(body.seconds);
        const ms = Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : 0;
        const { session: fresh, renewed } = await freshSession(me);
        const track = await resolveTrack(fresh.at, rec.scUrl);
        const result = await postComment(fresh.at, track.id, text, ms);
        log('info', 'comment posted', { requestId, status: result.status, renewed });
        if (!result.ok) throw httpError(502, 'SoundCloud did not accept that comment. Comments may be turned off for this track.');
        return sealAgain(json(201, { ok: true }), fresh, renewed); // nothing from the SoundCloud reply is passed on
      }
      if (parts[2] === 'note' && parts.length === 3 && method === 'PUT') {
        limit('write', ip);
        if (!sameOrigin(req)) throw httpError(403, 'Not allowed.');
        if (!isReviewer) throw httpError(403, 'That reviewer link is not valid any more.');
        if (!session) throw httpError(401, 'Please sign in with SoundCloud first.');
        const body = await readBody(req);
        const text = cleanText(body.text, 12000);
        const notes = { ...(rec.notes || {}) };
        const key = String(session.uid);
        notes[key] = { name: cleanText(session.name, 80), text, shared: !!(notes[key] && notes[key].shared), updatedAt: new Date().toISOString() };
        await pages.set(id, { ...rec, notes });
        return json(200, { ok: true });
      }
      if (parts[2] === 'notes' && parts[3] && parts[4] === 'share' && method === 'PUT') {
        limit('write', ip);
        if (!isOwner) throw httpError(403, 'Only the owner of this entry can do that.');
        if (session && !okToken(rec, token) && !sameOrigin(req)) throw httpError(403, 'Not allowed.');
        const body = await readBody(req);
        const key = parts[3].slice(0, 40);
        if (!rec.notes || !rec.notes[key]) throw httpError(404, 'Note not found.');
        await pages.set(id, { ...rec, notes: { ...rec.notes, [key]: { ...rec.notes[key], shared: !!body.shared } } });
        return json(200, { ok: true });
      }
      if (parts[2] === 'reviewer-link' && parts.length === 3 && method === 'POST') {
        limit('write', ip);
        if (!isOwner) throw httpError(403, 'Only the owner of this entry can do that.');
        if (session && !okToken(rec, token) && !sameOrigin(req)) throw httpError(403, 'Not allowed.');
        const reviewerToken = crypto.randomBytes(18).toString('base64url');
        await pages.set(id, { ...rec, reviewerHash: sha(reviewerToken) });
        return json(200, { reviewerToken, reviewerPath: '/p/' + id + '#review=' + reviewerToken });
      }

      if (parts.length === 2 && method === 'GET') {
        const live = await loadLive(rec.scUrl);
        return json(200, { record: publicRec, sc: live });
      }
      if (parts[2] === 'edit' && method === 'GET') {
        if (!isOwner) throw httpError(403, 'That edit link is not valid.');
        const live = await loadLive(rec.scUrl);
        return json(200, { record: { ...publicRec, scUrl: rec.scUrl }, sc: live });
      }
      if (parts.length === 2 && method === 'PUT') {
        if (!isOwner) throw httpError(403, 'That edit link is not valid.');
        const body = await readBody(req);
        const next = { ...rec, ...cleanInput(body), updatedAt: new Date().toISOString() };
        if (body.scUrl && cleanUrl(body.scUrl) !== rec.scUrl) {
          const nu = cleanUrl(body.scUrl);
          if (!nu) throw httpError(400, 'Please paste a SoundCloud track link.');
          await loadLive(nu); next.scUrl = nu;
        }
        await pages.set(id, next);
        return json(200, { ok: true, viewPath: '/p/' + id });
      }
      if (parts.length === 2 && method === 'DELETE') {
        if (!isOwner) throw httpError(403, 'That edit link is not valid.');
        await pages.del(id);
        return json(200, { ok: true });
      }
    }
    return json(404, { error: 'Not found.' });
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) log('error', 'request failed', { requestId, ...errorFields(e) });
    const show = e.expose !== undefined ? e.expose : status < 500;
    const res = json(status, { error: show ? e.message : 'Something went wrong on our side. Please try again in a moment.' });
    if (e.retryAfter) res.headers.set('retry-after', String(e.retryAfter));
    return res;
  }
}
