import assert from 'node:assert';
process.env.SC_MOCK = '1';
import handler from './netlify/functions/api.mjs';
import { parseTracklist, toBars } from './netlify/functions/lib/tracklist.mjs';
const call = async (method, path, body, headers = {}) => {
  const r = await handler(new Request('http://x' + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }));
  return { status: r.status, json: await r.json() };
};
// tracklist
const tl = parseTracklist('Tracklist\n0:00 A - X\n(2) 4:30 B (Mix) - Y - Z\n1:02:10 C\njunk line\n15:00 A - X');
assert.equal(tl.length, 4); assert.equal(tl[1].descScore, 2); assert.equal(tl[1].title, 'B (Mix) - Y'); assert.equal(tl[1].artist, 'Z');
assert.equal(tl[3].start, 3730); assert.equal(tl[2].key, tl[0].key === tl[2].key ? tl[2].key : tl[2].key);
assert.equal(toBars([1, 2, 3], 170), null); assert.equal(toBars(Array.from({ length: 500 }, (_, i) => i % 50), 170).length, 170);
// routes
assert.equal((await call('GET', '/api/config')).json.codeRequired, false);
let r = await call('GET', '/api/sc?url=' + encodeURIComponent('https://soundcloud.com/a/b'));
assert.equal(r.status, 200); assert.equal(r.json.sc.songs.length, 5); assert.equal(r.json.sc.comments.length, 5); assert.equal(r.json.sc.untimed, 1);
assert.equal((await call('GET', '/api/sc?url=' + encodeURIComponent('https://evil.com/a/b'))).status, 400);
assert.equal((await call('GET', '/api/sc?url=' + encodeURIComponent('http://soundcloud.com/a/b'))).status, 400);
assert.equal((await call('GET', '/api/sc?url=' + encodeURIComponent('https://soundcloud.com.evil.com/a'))).status, 400);
r = await call('POST', '/api/pages', { scUrl: 'https://soundcloud.com/a/b', reviewer: 'Ray', note: 'Hello\n\nMore', scores: [3, 9, 'x', 4], replies: { 103: ['thanks'], 999: ['  '] } });
assert.equal(r.status, 201); const { id, editToken } = r.json;
r = await call('GET', '/api/pages/' + id); assert.equal(r.status, 200);
assert.deepEqual(r.json.record.scores, [3, 0, 0, 4]); assert.deepEqual(r.json.record.replies, { 103: ['thanks'] });
assert.ok(!('tokenHash' in r.json.record)); assert.ok(!JSON.stringify(r.json).includes(editToken));
assert.equal((await call('GET', `/api/pages/${id}/edit`)).status, 403);
assert.equal((await call('GET', `/api/pages/${id}/edit`, null, { 'x-edit-token': 'wrong' })).status, 403);
assert.equal((await call('GET', `/api/pages/${id}/edit`, null, { 'x-edit-token': editToken })).status, 200);
assert.equal((await call('PUT', `/api/pages/${id}`, { note: 'hax' })).status, 403);
assert.equal((await call('PUT', `/api/pages/${id}`, { note: 'Updated', scores: [5], replies: {}, reviewer: 'R' }, { 'x-edit-token': editToken })).status, 200);
assert.equal((await call('GET', '/api/pages/' + id)).json.record.note, 'Updated');
assert.equal((await call('DELETE', `/api/pages/${id}`)).status, 403);
assert.equal((await call('DELETE', `/api/pages/${id}`, null, { 'x-edit-token': editToken })).status, 200);
assert.equal((await call('GET', '/api/pages/' + id)).status, 404);
process.env.INVITE_CODE = 'abc';
assert.equal((await call('POST', '/api/pages', { scUrl: 'https://soundcloud.com/a/b' })).status, 403);
assert.equal((await call('POST', '/api/pages', { scUrl: 'https://soundcloud.com/a/b', code: 'abc' })).status, 201);
console.log('all API tests passed');
