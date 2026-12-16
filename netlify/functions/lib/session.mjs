// Sign-in with SoundCloud: PKCE helpers and a sealed (encrypted + tamper-proof) session cookie.
// The cookie holds the signed-in person's SoundCloud id, name and short-lived access token.
// Nothing here is saved on the server.
import crypto from 'node:crypto';
import { httpError } from './soundcloud.mjs';

export const SESSION_COOKIE = 'mj_session';
export const OAUTH_COOKIE = 'mj_oauth';

function key() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw httpError(500, 'SESSION_SECRET is not set on the server.', false);
  return crypto.createHash('sha256').update('mix-journal-session:' + s).digest();
}

export function seal(data, ttlSeconds) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify({ d: data, e: Date.now() + ttlSeconds * 1000 }), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

export function open(token) {
  try {
    const raw = Buffer.from(String(token), 'base64url');
    if (raw.length < 29) return null;
    const d = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    const obj = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
    return obj && obj.e > Date.now() ? obj.d : null;
  } catch {
    return null;
  }
}

export function readCookie(req, name) {
  const header = req.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function cookieHeader(name, value, maxAgeSeconds, secure) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}` + (secure ? '; Secure' : '');
}

export function getSession(req) {
  const raw = readCookie(req, SESSION_COOKIE);
  const s = raw && open(raw);
  return s && s.uid && s.token ? s : null;
}

// PKCE (RFC 7636): a random verifier and its S256 challenge.
export function pkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
}
export const challengeFor = (verifier) => crypto.createHash('sha256').update(verifier).digest('base64url');

// Only same-site paths may be used as the "come back to" address (no open redirects).
export function safeNext(next) {
  const n = String(next == null ? '' : next);
  return /^\/(?![/\\])[^\r\n]*$/.test(n) && n.length < 300 ? n : '/';
}

// A browser POST from another website must not be able to use someone's session.
export function sameOrigin(req) {
  const o = req.headers.get('origin');
  if (!o) return true;
  try { return new URL(o).host === new URL(req.url).host; } catch { return false; }
}
