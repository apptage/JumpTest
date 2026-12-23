// Miaro Accounts endpoints: the rules, without Supabase, so they can be tested
// with the guide's sample values (scripts/test-passport.mjs). WebCrypto only:
// the same file runs in Deno and in Node.

const enc = new TextEncoder();
const MAX_SKEW = 300;      // signed calls: 5 minutes either way
const TOKEN_LEEWAY = 30;   // login tokens: 30 seconds
const REASONS = ['access_removed', 'user_disabled', 'user_deleted'];

const reply = (status, body, headers = {}) => ({ status, body, headers: { 'Cache-Control': 'no-store', ...headers } });
const refuse = (status, error) => reply(status, { error });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64urlToBytes = (s) => {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('bad base64url');
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
};
const hmacKey = (secret, use) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [use]);
export const sha256Hex = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* server-to-server calls: HMAC over "<timestamp>.<raw body>" */
export async function validSignature(headers, rawBody, secret, now) {
  const ts = headers.get('x-passport-timestamp') || '';
  const sig = headers.get('x-passport-signature') || '';
  if (!/^\d+$/.test(ts) || Math.abs(now - Number(ts)) > MAX_SKEW) return false;
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), enc.encode(`${ts}.${rawBody}`));
  return sameText(sig, `sha256=${hex(mac)}`);
}

/* the 60-second login token (JWT, HS256 only). Returns its claims or null. */
export async function readLoginToken(token, cfg, now) {
  try {
    const [h, p, s, extra] = String(token || '').split('.');
    if (!h || !p || !s || extra !== undefined) return null;
    const parse = (part) => JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
    if (parse(h).alg !== 'HS256') return null;
    if (!(await crypto.subtle.verify('HMAC', await hmacKey(cfg.secret, 'verify'), b64urlToBytes(s), enc.encode(`${h}.${p}`)))) return null;
    const c = parse(p);
    if (c.iss !== cfg.issuer || c.aud !== cfg.portalKey) return null;
    if (typeof c.exp !== 'number' || now > c.exp + TOKEN_LEEWAY) return null;
    if (typeof c.iat !== 'number' || c.iat > now + TOKEN_LEEWAY) return null;
    if (typeof c.sub !== 'string' || !c.sub) return null;
    if (typeof c.jti !== 'string' || !c.jti || c.jti.length > 64) return null;
    return c;
  } catch {
    return null;
  }
}

/* 5.1 create or update a person */
async function saveUser(rawBody, store, domain) {
  let b;
  try { b = JSON.parse(rawBody); } catch { return refuse(400, 'The body is not valid JSON'); }
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const passportId = text(b?.passportUserId);
  const email = text(b?.email).toLowerCase();
  const name = text(b?.name);
  if (!passportId || !email || !name) return refuse(400, 'passportUserId, email and name are required');
  if (passportId.length > 64) return refuse(400, 'passportUserId is too long');
  if (!/^[^\s@]+@[^\s@]+$/.test(email) || !email.endsWith(`@${domain}`)) {
    return refuse(422, `Only @${domain} email addresses can use this portal`);
  }

  const find = async () => {
    const rows = await store.find(passportId, email);
    return { linked: rows.find((r) => r.passportId === passportId), byEmail: rows.find((r) => r.email.toLowerCase() === email) };
  };
  let { linked, byEmail } = await find();
  if (!linked && !byEmail) {
    // the same call can arrive twice at once: whoever loses finds the other's account
    const failed = await store.createLogin(email, name);
    ({ linked, byEmail } = await find());
    if (!linked && !byEmail) throw new Error(failed || 'The account could not be created');
  }
  if (linked && byEmail && linked.id !== byEmail.id) return refuse(409, 'This email already belongs to another person');
  if (!linked && byEmail.passportId && !byEmail.revoked) return refuse(409, 'This email is linked to another Miaro account');

  const person = linked || byEmail;
  await store.updateLogin(person, {
    email, name,
    // a sign-up nobody approved yet may have been made by someone else with this
    // email: its password stops working when the real person is linked
    resetPassword: !linked && person.pending,
    // someone marked as left here stays out until an Admin restores them
    allowSignIn: !person.left,
  });
  await store.save(person.id, passportId, email, name);
  return reply(200, { ok: true });
}

/* 5.2 block a person and end their sessions */
async function revokeUser(passportId, rawBody, store) {
  let reason = null;
  try { reason = JSON.parse(rawBody)?.reason; } catch { /* the reason is only for the record */ }
  await store.revoke(passportId, REASONS.includes(reason) ? reason : 'not given');
  return reply(200, { ok: true });
}

/* 5.3 log in: check the token, then hand the browser a one-time code. The app
   keeps its session in the browser, so a session can't be set here (5.4). */
async function logIn(token, store, cfg, now) {
  const c = await readLoginToken(token, cfg, now);
  if (!c) return refuse(401, 'This login link is invalid or has expired. Open the portal again from Miaro Accounts.');
  const person = (await store.find(c.sub, '')).find((r) => r.passportId === c.sub);
  const noAccess = !person || person.revoked || person.left;
  if (noAccess) return refuse(403, 'You don’t have access to this portal.');
  const code = hex(crypto.getRandomValues(new Uint8Array(32)));
  const fresh = await store.useToken(c.jti, new Date((c.exp + 60) * 1000).toISOString(), person.id, await sha256Hex(code));
  if (!fresh) return refuse(401, 'This login link was already used. Open the portal again from Miaro Accounts.');
  // after the #, so the code is never sent to a server or kept in its logs
  return reply(302, null, { Location: `/#sso_code=${code}` });
}

/* the app swaps the code for a Supabase one-time sign-in token */
async function exchange(rawBody, store) {
  let code = '';
  try { code = JSON.parse(rawBody)?.code; } catch { /* refused below */ }
  if (typeof code !== 'string' || !/^[0-9a-f]{64}$/.test(code)) return refuse(401, 'This login link is invalid or has expired.');
  const tokenHash = await store.takeCode(await sha256Hex(code));
  if (!tokenHash) return refuse(401, 'This login link has expired or was already used.');
  return reply(200, { tokenHash });
}

/* settings pasted into a dashboard easily pick up a line break or space at the end */
const cleanSettings = (c) => ({
  ...c,
  issuer: String(c.issuer ?? '').trim().replace(/\/$/, ''),
  portalKey: String(c.portalKey ?? '').trim(),
  secret: String(c.secret ?? '').trim(),
});

export async function handlePassport({ method, path, query, headers, rawBody }, store, settings, now = Math.floor(Date.now() / 1000)) {
  const cfg = cleanSettings(settings);
  if (!cfg.issuer || !cfg.portalKey || !cfg.secret) return refuse(503, 'Miaro Accounts is not set up on this portal');
  const revoke = /^\/passport\/users\/([^/]+)\/revoke$/.exec(path);
  try {
    if (path === '/passport/sso') {
      return method === 'GET' ? await logIn(query.get('token'), store, cfg, now) : refuse(405, 'Method not allowed');
    }
    if (path === '/passport/exchange') {
      return method === 'POST' ? await exchange(rawBody, store) : refuse(405, 'Method not allowed');
    }
    if (path === '/passport/users' || revoke) {
      if (method !== 'POST') return refuse(405, 'Method not allowed');
      if (!(await validSignature(headers, rawBody, cfg.secret, now))) return refuse(401, 'Invalid signature');
      return revoke ? await revokeUser(decodeURIComponent(revoke[1]), rawBody, store) : await saveUser(rawBody, store, cfg.domain);
    }
    return refuse(404, 'Not found');
  } catch (e) {
    // not saved: Miaro Accounts must try again. Details go to the function's log only.
    console.error('passport', path.replace(/users\/.*/, 'users/…'), e instanceof Error ? e.message : e);
    return refuse(500, 'Something went wrong. Please try again.');
  }
}
