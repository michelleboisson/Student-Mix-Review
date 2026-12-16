// Best-effort per-IP limiter. Serverless instances are separate, so this is a speed bump
// against casual abuse, not a hard guarantee (see README for platform-level limits).
const hits = new Map();

export const LIMITS = {
  sc:     { max: 60,  windowMs: 10 * 60 * 1000 },   // link previews
  view:   { max: 120, windowMs: 60 * 1000 },        // page loads (each reads SoundCloud live)
  create: { max: 30,  windowMs: 60 * 60 * 1000 },   // new pages
  write:  { max: 60,  windowMs: 10 * 60 * 1000 },   // edits, deletes, edit-link checks
  auth:   { max: 60,  windowMs: 10 * 60 * 1000 },   // sign-in start and callback
};

// Returns 0 if allowed, otherwise the number of seconds to wait.
export function rateLimit(bucket, ip, now = Date.now()) {
  const { max, windowMs } = LIMITS[bucket];
  const key = bucket + ':' + ip;
  const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) { hits.set(key, recent); return Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)); }
  recent.push(now); hits.set(key, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] > 3600000) hits.delete(k);
  return 0;
}

export function resetLimits() { hits.clear(); }
