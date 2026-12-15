import crypto from 'node:crypto';

export const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

// Constant-time string comparison (hashes both sides first so lengths never leak).
export function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

export function clientIp(req, context) {
  return (context && context.ip) || req.headers.get('x-nf-client-connection-ip')
    || (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
}

export function isProduction() {
  return process.env.NETLIFY === 'true' || process.env.CONTEXT === 'production' || process.env.NODE_ENV === 'production';
}

// Only genuine SoundCloud CDN hosts (rejects look-alikes such as evilsndcdn.com).
export function isSndcdnHost(hostname) {
  const h = String(hostname).toLowerCase();
  return h === 'sndcdn.com' || h.endsWith('.sndcdn.com');
}
