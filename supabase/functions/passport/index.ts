// Edge Function: passport
// Lets people open this app from Miaro Accounts (the company sign-in) and keeps
// accounts in step with it. The rules are in core.js; this file is the database side.
//   POST /passport/users               create or update a person   (signed)
//   POST /passport/users/<id>/revoke   block a person               (signed)
//   GET  /passport/sso?token=…         log in from Miaro Accounts
//   POST /passport/exchange            the app swaps its one-time code
// The app's own address passes these through (app/passport/[...path]/route.js).
//
// Secrets (supabase secrets set …, never in the repo or the front end):
//   SSO_URL, SSO_PORTAL_KEY, SSO_SHARED_SECRET. Without them it answers 503.
// Deploy:  supabase functions deploy passport --no-verify-jwt
//   (no Supabase login on these calls: they carry their own signature or token)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { handlePassport } from './core.js';

const BLOCKED = '876000h'; // the same block admin-user-status uses

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const randomPassword = () => {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)); // 44 characters nobody knows
};

async function rpc(name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}

const store = {
  async find(passportId: string, email: string) {
    const rows = await rpc('passport_find', { p_passport: passportId, p_email: email });
    return (rows ?? []).map((r: Record<string, unknown>) => ({
      id: r.id, email: String(r.email ?? ''), name: r.name, passportId: r.passport_user_id,
      revoked: r.sso_revoked, left: r.is_left, pending: r.pending,
    }));
  },
  // returns why it failed, or null. The database's sign-up rule makes the profile.
  async createLogin(email: string, name: string) {
    const { error } = await admin.auth.admin.createUser({
      email, password: randomPassword(), email_confirm: true, user_metadata: { name, role: 'Developer' },
    });
    return error ? error.message : null;
  },
  async updateLogin(person: { id: string }, o: { email: string; name: string; resetPassword: boolean; allowSignIn: boolean }) {
    const { error } = await admin.auth.admin.updateUserById(person.id, {
      email: o.email, email_confirm: true, user_metadata: { name: o.name },
      ...(o.resetPassword ? { password: randomPassword() } : {}),
      ...(o.allowSignIn ? { ban_duration: 'none' } : {}),
    });
    if (error) throw new Error(`updateUserById: ${error.message}`);
  },
  save: (id: string, passportId: string, email: string, name: string) =>
    rpc('passport_save', { p_user: id, p_passport: passportId, p_email: email, p_name: name }),
  async revoke(passportId: string, reason: string) {
    const id = await rpc('passport_revoke', { p_passport: passportId, p_reason: reason });
    if (!id) return; // unknown: nothing to do
    const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: BLOCKED });
    if (error) throw new Error(`block: ${error.message}`);
  },
  useToken: (jti: string, expires: string, id: string, codeHash: string) =>
    rpc('passport_use_token', { p_jti: jti, p_expires: expires, p_user: id, p_code_hash: codeHash }),
  async takeCode(codeHash: string) {
    const email = await rpc('passport_take_code', { p_code_hash: codeHash });
    if (!email) return null;
    const { data, error } = await admin.auth.admin.generateLink({ type: 'magiclink', email }); // sends no email
    if (error) throw new Error(`generateLink: ${error.message}`);
    return data.properties.hashed_token;
  },
};

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const res = await handlePassport(
    { method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, rawBody: await req.text() },
    store,
    {
      issuer: (Deno.env.get('SSO_URL') ?? '').replace(/\/$/, ''),
      portalKey: Deno.env.get('SSO_PORTAL_KEY') ?? '',
      secret: Deno.env.get('SSO_SHARED_SECRET') ?? '',
      domain: 'jumppace.com',
    },
  );
  return new Response(res.body === null ? null : JSON.stringify(res.body), {
    status: res.status,
    headers: { ...res.headers, ...(res.body === null ? {} : { 'Content-Type': 'application/json' }) },
  });
});
