// One JSON object per line, easy to search in Netlify's function logs.
// LOG_LEVEL: "info" (default), "warn", "error" or "silent". Never pass secrets, tokens, page notes or IP addresses in here.
const ORDER = { info: 0, warn: 1, error: 2, silent: 3 };

export function log(level, msg, fields = {}) {
  const min = ORDER[process.env.LOG_LEVEL] ?? 0;
  if (ORDER[level] < min) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line);
}

export function errorFields(e) {
  return { error: e && e.message, status: e && e.status, stack: e && e.stack ? String(e.stack).split('\n').slice(0, 6).join(' | ') : undefined };
}
