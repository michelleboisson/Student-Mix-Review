import crypto from 'node:crypto';
import { getKV } from './lib/store.mjs';
import { loadLive, cleanUrl, httpError } from './lib/soundcloud.mjs';

export const config = { path: '/api/*' };

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rid = () => crypto.randomBytes(9).toString('base64url');
const okToken = (record, token) => {
  if (!token || !record || !record.tokenHash) return false;
  const a = Buffer.from(sha(token)), b = Buffer.from(record.tokenHash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Only what the student typed is saved. Nothing from SoundCloud is stored.
function cleanInput(body, songCount) {
  const str = (v, n) => String(v == null ? '' : v).replace(/\u0000/g, '').slice(0, n);
  const scores = Array.isArray(body.scores) ? body.scores.slice(0, 60).map((s) => { const n = Number(s); return Number.isInteger(n) && n >= 1 && n <= 7 ? n : 0; }) : [];
  const replies = {};
  if (body.replies && typeof body.replies === 'object') {
    for (const [cid, list] of Object.entries(body.replies).slice(0, 300)) {
      const arr = (Array.isArray(list) ? list : [list]).map((t) => str(t, 600).trim()).filter(Boolean).slice(0, 5);
      if (arr.length) replies[str(cid, 40)] = arr;
    }
  }
  return { reviewer: str(body.reviewer, 80).trim(), note: str(body.note, 12000), scores, replies };
}

async function readBody(req) {
  const text = await req.text();
  if (text.length > 200000) throw httpError(413, 'That is too much text.');
  try { return JSON.parse(text || '{}'); } catch { throw httpError(400, 'Bad request.'); }
}

export default async function handler(req) {
  try {
    const url = new URL(req.url);
    const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
    const pages = await getKV('pages');
    const method = req.method;

    if (parts[0] === 'config' && method === 'GET') {
      return json(200, { codeRequired: !!process.env.INVITE_CODE });
    }

    if (parts[0] === 'sc' && method === 'GET') {
      const live = await loadLive(url.searchParams.get('url'));
      return json(200, { sc: live });
    }

    if (parts[0] === 'pages' && parts.length === 1 && method === 'POST') {
      const body = await readBody(req);
      if (process.env.INVITE_CODE && body.code !== process.env.INVITE_CODE) throw httpError(403, 'That class code is not right.');
      const scUrl = cleanUrl(body.scUrl);
      if (!scUrl) throw httpError(400, 'Please paste a SoundCloud track link.');
      await loadLive(scUrl); // makes sure the track can be read before saving
      const id = rid(), token = crypto.randomBytes(18).toString('base64url');
      const rec = { id, scUrl, ...cleanInput(body), tokenHash: sha(token), createdAt: new Date().toISOString() };
      await pages.set(id, rec);
      return json(201, { id, editToken: token, viewPath: '/p/' + id, editPath: '/?edit=' + id + '&token=' + token });
    }

    if (parts[0] === 'pages' && parts[1]) {
      const id = parts[1].slice(0, 40);
      const rec = await pages.get(id);
      if (!rec) throw httpError(404, 'Page not found.');
      const token = req.headers.get('x-edit-token');
      const publicRec = { reviewer: rec.reviewer, note: rec.note, scores: rec.scores, replies: rec.replies };

      if (parts.length === 2 && method === 'GET') {
        const live = await loadLive(rec.scUrl);
        return json(200, { record: publicRec, sc: live });
      }
      if (parts[2] === 'edit' && method === 'GET') {
        if (!okToken(rec, token)) throw httpError(403, 'That edit link is not valid.');
        const live = await loadLive(rec.scUrl);
        return json(200, { record: { ...publicRec, scUrl: rec.scUrl }, sc: live });
      }
      if (parts.length === 2 && method === 'PUT') {
        if (!okToken(rec, token)) throw httpError(403, 'That edit link is not valid.');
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
        if (!okToken(rec, token)) throw httpError(403, 'That edit link is not valid.');
        await pages.del(id);
        return json(200, { ok: true });
      }
    }
    return json(404, { error: 'Not found.' });
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    return json(status, { error: status >= 500 && !e.status ? 'Something went wrong.' : e.message });
  }
}
