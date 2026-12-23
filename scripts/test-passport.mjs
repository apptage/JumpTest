// Checks the Miaro Accounts endpoints with the guide's own sample values and an
// in-memory database. Touches nothing real.  Run: node scripts/test-passport.mjs
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { handlePassport, validSignature, readLoginToken, sha256Hex } from '../supabase/functions/passport/core.js';

const secret = 'example-shared-secret-do-not-use-0123456789';
const cfg = { issuer: 'https://sso.example.com', portalKey: 'your-portal-key', secret, domain: 'company.com' };
const NOW = 1767225630;
const people = []; const tokens = new Map(); let n = 0; const calls = [];
const store = {
  find: async (pid, email) => people.filter((p) => p.passportId === pid || p.email.toLowerCase() === email).map((p) => ({ ...p })),
  createLogin: async (email, name) => { people.push({ id: ++n, email, name, role: 'Developer', passportId: null, revoked: false, left: false, pending: true }); return null; },
  updateLogin: async (p, o) => { calls.push({ id: p.id, ...o }); },
  save: async (id, passportId, email, name) => Object.assign(people.find((p) => p.id === id), { passportId, email, name, revoked: false, pending: false }),
  revoke: async (pid) => { const p = people.find((x) => x.passportId === pid); if (p) p.revoked = true; },
  useToken: async (jti, exp, id, codeHash) => { if (tokens.has(jti)) return false; tokens.set(jti, { id, codeHash }); return true; },
  takeCode: async (h) => { const t = [...tokens.values()].find((x) => x.codeHash === h); if (!t) return null; t.codeHash = null; return 'supabase-token'; },
};
const sign = (ts, body, key = secret) => `sha256=${crypto.createHmac('sha256', key).update(`${ts}.${body}`).digest('hex')}`;
const call = (method, url, { body = '', headers = {} } = {}, c = cfg, now = NOW) => {
  const u = new URL(url, 'http://x');
  return handlePassport({ method, path: u.pathname, query: u.searchParams, headers: new Headers(headers), rawBody: body }, store, c, now);
};
const signed = (url, data, key) => { const body = JSON.stringify(data); return call('POST', url, { body, headers: { 'X-Passport-Timestamp': String(NOW), 'X-Passport-Signature': sign(NOW, body, key) } }); };
const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const jwt = (claims = {}, { key = secret, alg = 'HS256' } = {}) => {
  const head = b64({ alg, typ: 'JWT' });
  const body = b64({ iss: cfg.issuer, aud: cfg.portalKey, sub: 'p1', iat: NOW, exp: NOW + 60, jti: crypto.randomUUID(), ...claims });
  return `${head}.${body}.${alg === 'none' ? '' : crypto.createHmac('sha256', key).update(`${head}.${body}`).digest('base64url')}`;
};
const login = (t) => call('GET', `/passport/sso?token=${t}`);

let count = 0;
const test = async (name, fn) => { try { await fn(); count++; console.log('ok   ', name); } catch (e) { process.exitCode = 1; console.log('FAIL ', name, '\n      ', e.message.split('\n').slice(0, 6).join(' ')); } };

const guideBody = '{"passportUserId":"6650f0c2a1b2c3d4e5f60718","email":"jane.doe@company.com","name":"Jane Doe","employeeId":"JP-0142"}';
const guideToken = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJlbWFpbCI6ImphbmUuZG9lQGNvbXBhbnkuY29tIiwibmFtZSI6IkphbmUgRG9lIiwiaXNzIjoiaHR0cHM6Ly9zc28uZXhhbXBsZS5jb20iLCJzdWIiOiI2NjUwZjBjMmExYjJjM2Q0ZTVmNjA3MTgiLCJhdWQiOiJ5b3VyLXBvcnRhbC1rZXkiLCJpYXQiOjE3NjcyMjU2MDAsImV4cCI6MTc2NzIyNTY2MCwianRpIjoiWmszcTlWMHBMMnhXbThhVDFjWWJRdyJ9.JCa8eAwcrYJQXvuEu6VLIYHvL4k_yJTNQe3WhxEs59o';
const H = (sig, ts = '1767225600') => new Headers({ 'X-Passport-Timestamp': ts, 'X-Passport-Signature': `sha256=${sig}` });

await test('guide: create signature', async () => assert(await validSignature(H('c0ff2c36a308d47bfce6d30debd2931750a6141894dce75d9610701028c4b371'), guideBody, secret, NOW)));
await test('guide: revoke signature', async () => assert(await validSignature(H('05dd059604d7b10d466af3ec1b30b2c0a5156c2190bc2b1c1264ac4bb547b444'), '{"reason":"access_removed"}', secret, NOW)));
await test('guide: login token', async () => assert.equal((await readLoginToken(guideToken, cfg, NOW))?.jti, 'Zk3q9V0pL2xWm8aT1cYbQw'));
await test('guide: login token is expired today', async () => assert.equal(await readLoginToken(guideToken, cfg, NOW + 86400), null));

await test('signature: changed body, old time, wrong secret, missing', async () => {
  const s = sign(NOW, 'a');
  assert(!(await validSignature(H(s.slice(7), String(NOW)), 'b', secret, NOW)));
  assert(!(await validSignature(H(s.slice(7), String(NOW)), 'a', secret, NOW + 301)));
  assert.equal((await signed('/passport/users', { passportUserId: 'x', email: 'x@company.com', name: 'X' }, 'wrong')).status, 401);
  assert.equal((await call('POST', '/passport/users')).status, 401);
  assert.equal(people.length, 0);
});
await test('not set up: 503 on all', async () => { for (const [m, u] of [['GET', '/passport/sso'], ['POST', '/passport/users'], ['POST', '/passport/users/a/revoke'], ['POST', '/passport/exchange']]) assert.equal((await call(m, u, {}, { ...cfg, secret: '' })).status, 503); });
await test('health check: 401 without token or signature', async () => assert.equal((await call('GET', '/passport/sso')).status, 401));

await test('new person: created, approved, lowest role; unknown fields fine', async () => {
  assert.equal((await signed('/passport/users', { passportUserId: 'p1', email: 'New@Company.com', name: 'New', department: null, extra: 1 })).status, 200);
  assert.deepEqual([people[0].email, people[0].role, people[0].pending, people[0].passportId], ['new@company.com', 'Developer', false, 'p1']);
});
await test('same call again: no second account', async () => { assert.equal((await signed('/passport/users', { passportUserId: 'p1', email: 'new@company.com', name: 'New' })).status, 200); assert.equal(people.length, 1); });
people.push({ id: ++n, email: 'Lead@company.com', name: 'Lead', role: 'Team Lead', passportId: null, revoked: false, left: false, pending: false });
people.push({ id: ++n, email: 'gone@company.com', name: 'Gone', role: 'QA', passportId: null, revoked: false, left: true, pending: false });
people.push({ id: ++n, email: 'wait@company.com', name: 'Wait', role: 'QA', passportId: null, revoked: false, left: false, pending: true });
await test('existing person: linked by email, role and password kept', async () => { await signed('/passport/users', { passportUserId: 'p2', email: 'lead@company.com', name: 'Lead' }); assert.deepEqual([people[1].passportId, people[1].role], ['p2', 'Team Lead']); assert.equal(calls.at(-1).resetPassword, false); });
await test('unapproved sign-up: linked with a new password', async () => { await signed('/passport/users', { passportUserId: 'p4', email: 'wait@company.com', name: 'Wait' }); assert.equal(calls.at(-1).resetPassword, true); });
await test('marked as left here: linked but stays out', async () => { assert.equal((await signed('/passport/users', { passportUserId: 'p3', email: 'gone@company.com', name: 'Gone' })).status, 200); assert.equal(calls.at(-1).allowSignIn, false); assert.equal((await login(jwt({ sub: 'p3' }))).status, 403); });
await test('409: email linked elsewhere, or new email taken', async () => {
  assert.equal((await signed('/passport/users', { passportUserId: 'p9', email: 'lead@company.com', name: 'L' })).status, 409);
  assert.equal((await signed('/passport/users', { passportUserId: 'p1', email: 'lead@company.com', name: 'L' })).status, 409);
});
await test('400 missing fields, 422 other email domain', async () => { assert.equal((await signed('/passport/users', { email: 'a@company.com' })).status, 400); assert.equal((await signed('/passport/users', { passportUserId: 'z', email: 'a@evil.com', name: 'A' })).status, 422); });

let code;
await test('login: 302 with a code after the #', async () => { const t = jwt(); const r = await login(t); assert.equal(r.status, 302); code = /^\/#sso_code=([0-9a-f]{64})$/.exec(r.headers.Location)[1]; assert.equal((await login(t)).status, 401); assert(![...tokens.values()].some((x) => x.codeHash === code)); const h = await sha256Hex(code); assert([...tokens.values()].some((x) => x.codeHash === h)); });
await test('code: works once', async () => { const x = () => call('POST', '/passport/exchange', { body: JSON.stringify({ code }) }); assert.deepEqual((await x()).body, { tokenHash: 'supabase-token' }); assert.equal((await x()).status, 401); });
await test('login refused: wrong secret, portal, address, expired, alg none, unknown', async () => {
  for (const t of [jwt({}, { key: 'no' }), jwt({ aud: 'x' }), jwt({ iss: 'https://sso.example.com/' }), jwt({ exp: NOW - 31 }), jwt({}, { alg: 'none' }), jwt({}, { alg: 'HS512' }), 'a.b.c', '']) assert.equal((await login(t)).status, 401);
  assert.equal((await login(jwt({ sub: 'nobody' }))).status, 403);
});
await test('revoke: blocks, repeat and unknown are fine, giving back restores', async () => {
  for (const id of ['p2', 'p2', 'nobody']) assert.equal((await signed(`/passport/users/${id}/revoke`, { reason: 'access_removed' })).status, 200);
  assert.equal((await login(jwt({ sub: 'p2' }))).status, 403);
  await signed('/passport/users', { passportUserId: 'p2', email: 'lead@company.com', name: 'Lead' });
  assert.equal((await login(jwt({ sub: 'p2' }))).status, 302); assert.equal(people[1].role, 'Team Lead');
});
await test('database failure: 500, so Miaro Accounts retries', async () => { const save = store.save; store.save = async () => { throw new Error('test failure'); }; const e = console.error; console.error = () => {}; assert.equal((await signed('/passport/users', { passportUserId: 'p1', email: 'new@company.com', name: 'New' })).status, 500); store.save = save; console.error = e; });
await test('settings pasted with a line break, space or slash still work', async () => {
  const messy = { ...cfg, issuer: `${cfg.issuer}/\n`, portalKey: ` ${cfg.portalKey}\n`, secret: `${secret}\r\n` };
  assert.equal((await call('GET', `/passport/sso?token=${jwt()}`, {}, messy)).status, 302);
  assert.equal((await call('GET', '/passport/sso', {}, { ...cfg, secret: ' \n' })).status, 503);
});
console.log(`${count} passed`);
