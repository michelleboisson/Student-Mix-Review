// Tiny key-value store: Netlify Blobs when deployed, plain files when running locally.
import fs from 'node:fs/promises';
import path from 'node:path';

export async function getKV(name) {
  if (process.env.NETLIFY || process.env.NETLIFY_BLOBS_CONTEXT) {
    const { getStore } = await import('@netlify/blobs');
    const s = getStore(name);
    return {
      get: async (k) => (await s.get(k, { type: 'json' })) || null,
      set: async (k, v) => { await s.setJSON(k, v); },
      del: async (k) => { await s.delete(k); },
    };
  }
  const dir = path.join(process.cwd(), '.data', name);
  await fs.mkdir(dir, { recursive: true });
  const file = (k) => path.join(dir, k.replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
  return {
    get: async (k) => { try { return JSON.parse(await fs.readFile(file(k), 'utf8')); } catch { return null; } },
    set: async (k, v) => { await fs.writeFile(file(k), JSON.stringify(v)); },
    del: async (k) => { try { await fs.unlink(file(k)); } catch {} },
  };
}
