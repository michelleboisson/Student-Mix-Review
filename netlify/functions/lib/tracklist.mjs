// Reads a tracklist out of a SoundCloud description.
// Accepted lines:  "0:00 Title - Artist"   "(3) 15:55 Title - Artist"   "[3] 1:02:10 Title - Artist"
export function parseTracklist(desc = '') {
  const songs = [];
  for (const raw of String(desc).split(/\r?\n/)) {
    const m = raw.match(/^\s*(?:[(\[]([1-7])[)\]]\s*)?(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–—.)]?\s+(.+?)\s*$/);
    if (!m) continue;
    const parts = m[2].split(':').map(Number);
    const start = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
    const rest = m[3];
    const i = rest.lastIndexOf(' - ');
    const title = i > 0 ? rest.slice(0, i).trim() : rest;
    const artist = i > 0 ? rest.slice(i + 3).trim() : '';
    songs.push({ start, title: title.slice(0, 200), artist: artist.slice(0, 200), descScore: m[1] ? Number(m[1]) : 0 });
  }
  songs.sort((a, b) => a.start - b.start);
  const first = {};
  return songs.slice(0, 60).map((s, i) => {
    const key = (s.title + '|' + s.artist).toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (first[key] === undefined) first[key] = i;
    return { ...s, key: 'k' + first[key] };
  });
}

// Turns a list of peak samples into n bars, stretched so quiet parts sit at 14 and loud parts at 100.
export function toBars(samples, n = 170) {
  if (!Array.isArray(samples) || samples.length < 10) return null;
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * samples.length / n), z = Math.max(a + 1, Math.floor((i + 1) * samples.length / n));
    let s = 0; for (let j = a; j < z; j++) s += Math.abs(Number(samples[j]) || 0);
    out.push(s / (z - a));
  }
  const sorted = out.slice().sort((x, y) => x - y);
  const lo = sorted[Math.floor(0.05 * (n - 1))], hi = sorted[Math.floor(0.98 * (n - 1))];
  const span = hi - lo || 1;
  return out.map((v) => Math.round(14 + 86 * Math.min(1, Math.max(0, (v - lo) / span))));
}
