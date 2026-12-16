// Tiny key-value store: Netlify Blobs when deployed, plain files when running locally.
import fs from 'node:fs/promises';
import path from 'node:path';

export async function getKV(name) {
  if (process.env.NETLIFY || process.env.NETLIFY_BLOBS_CONTEXT) {
    const { getStore } = await import('@netlify/blobs');
    // strong consistency: a page you just saved can be read straight away (no "not found" after saving)
    const s = getStore({ name, consistency: 'strong' });
    return {
      get: async (k) => (await s.get(k, { type: 'json' })) || null,
      set: async (k, v) => { await s.setJSON(k, v); },
      del: async (k) => { await s.delete(k); },
      keys: async (prefix = '') => { const out = []; const r = await s.list({ prefix }); for (const b of r.blobs || []) out.push(b.key); return out; },
    };
  }
  const dir = path.join(process.cwd(), '.data', name);
  await fs.mkdir(dir, { recursive: true });
  const file = (k) => path.join(dir, k.replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
  const missing = (e) => e && e.code === 'ENOENT';
  return {
    get: async (k) => {
      try { return JSON.parse(await fs.readFile(file(k), 'utf8')); } catch (e) { if (missing(e)) return null; throw e; }
    },
    set: async (k, v) => { await fs.writeFile(file(k), JSON.stringify(v)); },
    del: async (k) => {
      try { await fs.unlink(file(k)); } catch (e) { if (!missing(e)) throw e; }
    },
    keys: async (prefix = '') => (await fs.readdir(dir)).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((k) => k.startsWith(prefix)),
  };
}
