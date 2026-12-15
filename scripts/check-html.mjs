// Syntax-checks every inline <script> in public/*.html (no browser needed).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const dir = path.join(process.cwd(), 'public');
let bad = 0, count = 0;
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.html'))) {
  const html = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
    count++;
    try { new vm.Script(m[1], { filename: f }); } catch (e) { bad++; console.error(`${f}: ${e.message}`); }
  }
}
console.log(`${count} inline scripts checked, ${bad} with syntax errors`);
process.exit(bad ? 1 : 0);
