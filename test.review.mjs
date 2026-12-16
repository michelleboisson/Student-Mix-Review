// Reviewer-link tests: who may comment, private notes, owner sharing, link regeneration. SoundCloud is a fake.
import assert from 'node:assert';
process.env.SC_MOCK = '1'; process.env.SC_CLIENT_ID = 'cid'; process.env.SC_CLIENT_SECRET = 'csecret'; process.env.SESSION_SECRET = 'test-secret-test-secret-1234';
import handler from './netlify/functions/api.mjs';
import { seal } from './netlify/functions/lib/session.mjs';
import { getKV } from './netlify/functions/lib/store.mjs';
import { sha } from './netlify/functions/lib/security.mjs';

const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
const posts = [];
let commentStatus = 201;
globalThis.fetch = async (url, opts = {}) => {
  url = String(url);
  if (url.startsWith('https://api.soundcloud.com/resolve')) return reply({ kind: 'track', id: 777, title: 'Mix', commentable: true });
  if (url === 'https://api.soundcloud.com/tracks/777/comments') { posts.push({ headers: opts.headers, body: String(opts.body) }); return reply({ id: 1, user: { username: 'x', full_name: 'Private Name', city: 'Somewhere' } }, commentStatus); }
  throw new Error('unexpected fetch ' + url);
};
const sess = (uid, name) => 'mj_session=' + seal({ uid: String(uid), name, avatar: null, at: 'tok', rt: 'r', atExp: Date.now() + 3600000, until: Date.now() + 3600000 }, 3600);
const call = (method, path, { cookie, rv, edit, body } = {}) => handler(new Request('https://app.test' + path, { method, headers: { ...(cookie ? { cookie } : {}), ...(rv ? { 'x-reviewer-token': rv } : {}), ...(edit ? { 'x-edit-token': edit } : {}), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }));

const pages = await getKV('pages');
const ID = 'rvtest1';
await pages.set(ID, { id: ID, scUrl: 'https://soundcloud.com/a/b', note: 'mine', scores: [], tokenHash: sha('edit-tok'), reviewerHash: sha('rev-tok'), ownerId: '100' });
const pub = async () => { const r = await call('GET', `/api/pages/${ID}`); assert.equal(r.status, 200); return r.text(); };
const jess = sess(42, 'Jess Here'), owner = sess(100, 'Student');

// role
let r = await call('GET', `/api/pages/${ID}/role`, { rv: 'rev-tok' }); let j = await r.json();
assert.equal(j.role, 'reviewer'); assert.equal(j.user, null);
r = await call('GET', `/api/pages/${ID}/role`, { rv: 'wrong' }); assert.equal((await r.json()).role, null);
r = await call('GET', `/api/pages/${ID}/role`, { cookie: owner }); j = await r.json(); assert.equal(j.role, 'owner');
r = await call('GET', `/api/pages/${ID}/role`, { edit: 'edit-tok' }); assert.equal((await r.json()).role, null, 'old edit links no longer work');
r = await call('GET', `/api/pages/${ID}/role`, { cookie: jess }); assert.equal((await r.json()).role, null);

// commenting needs the link and a sign-in
const c = { text: 'Nice blend', seconds: 12.5 };
r = await call('POST', `/api/pages/${ID}/comments`, { body: c }); assert.equal(r.status, 403);
r = await call('POST', `/api/pages/${ID}/comments`, { rv: 'rev-tok', body: c }); assert.equal(r.status, 401);
r = await call('POST', `/api/pages/${ID}/comments`, { cookie: jess, body: c }); assert.equal(r.status, 403, 'signed in but no reviewer link');
r = await call('POST', `/api/pages/${ID}/comments`, { cookie: jess, rv: 'rev-tok', body: c }); j = await r.json();
assert.equal(r.status, 201); assert.deepEqual(j, { ok: true }); assert.ok(!JSON.stringify(j).includes('Private Name'));
assert.ok(posts[0].body.includes('"timestamp":12500') && posts[0].body.includes('Nice blend'));
// replies are plain comments that start with @name, and the owner may reply without the reviewer link
r = await call('POST', `/api/pages/${ID}/comments`, { cookie: owner, body: { text: 'thanks!', seconds: 12.5, replyTo: 'jess-here' } }); assert.equal(r.status, 201);
assert.ok(posts[1].body.includes('@jess-here thanks!'));
r = await call('POST', `/api/pages/${ID}/comments`, { cookie: owner, body: { text: 'x', seconds: 1, replyTo: 'Jess Here' } }); assert.equal(r.status, 400, 'display names with spaces are not valid handles');
commentStatus = 403; r = await call('POST', `/api/pages/${ID}/comments`, { cookie: jess, rv: 'rev-tok', body: c }); assert.equal(r.status, 502); commentStatus = 201;
r = await call('POST', `/api/pages/${ID}/comments`, { cookie: jess, rv: 'rev-tok', body: { text: '  ' } }); assert.equal(r.status, 400);
// another site cannot post using the cookie
r = await handler(new Request('https://app.test/api/pages/' + ID + '/comments', { method: 'POST', headers: { cookie: jess, 'x-reviewer-token': 'rev-tok', origin: 'https://evil.test', 'content-type': 'application/json' }, body: JSON.stringify(c) })); assert.equal(r.status, 403);

// private note: saved per reviewer, hidden from the public until the owner shares it
r = await call('PUT', `/api/pages/${ID}/note`, { cookie: jess, body: { text: 'Great mix. **Score** 5' } }); assert.equal(r.status, 403, 'needs reviewer link');
r = await call('PUT', `/api/pages/${ID}/note`, { cookie: jess, rv: 'rev-tok', body: { text: 'Great mix. **Score** 5' } }); assert.equal(r.status, 200);
r = await call('GET', `/api/pages/${ID}/role`, { cookie: jess, rv: 'rev-tok' }); assert.equal((await r.json()).myNote, 'Great mix. **Score** 5');
const raw = await pub();
assert.ok(!raw.includes('Great mix'), 'private note must not be public');
r = await call('GET', `/api/pages/${ID}/role`, { cookie: owner }); j = await r.json();
assert.equal(j.notes.length, 1); assert.equal(j.notes[0].shared, false); assert.equal(j.notes[0].name, 'Jess Here');
r = await call('PUT', `/api/pages/${ID}/notes/42/share`, { cookie: jess, rv: 'rev-tok', body: { shared: true } }); assert.equal(r.status, 403, 'reviewers cannot publish');
r = await call('PUT', `/api/pages/${ID}/notes/42/share`, { cookie: owner, body: { shared: true } }); assert.equal(r.status, 200);
assert.ok((await pub()).includes('Great mix'));
// editing again keeps the owner's choice
await call('PUT', `/api/pages/${ID}/note`, { cookie: jess, rv: 'rev-tok', body: { text: 'Updated' } });
assert.ok((await pub()).includes('Updated'));
r = await call('PUT', `/api/pages/${ID}/notes/42/share`, { cookie: owner, body: { shared: false } }); assert.equal(r.status, 200);
assert.ok(!(await pub()).includes('Updated'));

// the owner can regenerate the reviewer link; the old one stops working
r = await call('POST', `/api/pages/${ID}/reviewer-link`, { cookie: jess }); assert.equal(r.status, 403);
r = await call('POST', `/api/pages/${ID}/reviewer-link`, { cookie: owner }); j = await r.json();
assert.ok(j.reviewerToken && j.reviewerPath === `/p/${ID}#review=${j.reviewerToken}`);
r = await call('GET', `/api/pages/${ID}/role`, { rv: 'rev-tok' }); assert.equal((await r.json()).role, null);
r = await call('GET', `/api/pages/${ID}/role`, { rv: j.reviewerToken }); assert.equal((await r.json()).role, 'reviewer');
assert.ok(!(await pub()).includes(j.reviewerToken));

// owner by sign-in can edit-read and delete; others cannot
r = await call('GET', `/api/pages/${ID}/edit`, { cookie: jess }); assert.equal(r.status, 404);
// delete my data: removes the owner's entries and a reviewer's notes elsewhere
await pages.set('rvtest2', { id: 'rvtest2', scUrl: 'https://soundcloud.com/a/c', note: '', scores: [], tokenHash: sha('x'), ownerId: '100', notes: {} });
await pages.set('rvtest3', { id: 'rvtest3', scUrl: 'https://soundcloud.com/a/d', note: '', scores: [], tokenHash: sha('y'), ownerId: '555', reviewerHash: sha('r3'), notes: { 42: { name: 'Jess Here', text: 'mine', shared: true }, 77: { name: 'Other', text: 'theirs', shared: true } } });
r = await call('DELETE', '/api/me/data', {}); assert.equal(r.status, 401);
r = await handler(new Request('https://app.test/api/me/data', { method: 'DELETE', headers: { cookie: jess, origin: 'https://evil.test' } })); assert.equal(r.status, 403);
r = await call('DELETE', '/api/me/data', { cookie: jess }); j = await r.json(); assert.equal(j.ok, true); assert.equal(j.notes, 2);
const left = await pages.get('rvtest3'); assert.ok(!left.notes[42] && left.notes[77], 'only my note is removed');
assert.ok(await pages.get('rvtest2'), 'other people entries stay');
r = await call('DELETE', '/api/me/data', { cookie: owner }); j = await r.json(); assert.ok(j.entries >= 2); assert.equal(await pages.get('rvtest2'), null); assert.equal(await pages.get(ID), null);
assert.ok(r.headers.getSetCookie().some((c) => c.startsWith('mj_session=;') || c.includes('Max-Age=0')));
await pages.del('rvtest3');
console.log('reviewer tests passed');
