// Edge Function: admin-user-status
// Marks a person as left (they resigned) or restores them, instead of deleting
// them and their history. Left: their sign-in is blocked, they come off their
// team and project memberships, and everything they did stays. Restore: they
// can sign in again and go back on their old team.
// Who:
//   Admin            anyone except themselves and other Admins (only Admins,
//                    since 17 Dec 2026)
// No one with org-wide power can lock out another such account from the app;
// the database records every change in public.account_audit.
//
// This function never deletes an account: accounts can't be deleted from the
// app at all (migration 202612300001).
//
// Body: { id: string, left: boolean }
// Deploy:  supabase functions deploy admin-user-status

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

type Profile = { id: string; role: string; name: string; sso_revoked?: boolean };

function mayChange(caller: Profile, target: Profile) {
  if (caller.id === target.id) return false;
  if (target.role === 'Admin') return false;
  // blocking sign-in (marking someone as left) is Admin-only (owner's decision, 17 Dec 2026)
  return caller.role === 'Admin';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    // 1) identify the caller from their JWT
    const caller = createClient(url, anon, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: { user: callerUser }, error: callerErr } = await caller.auth.getUser();
    if (callerErr || !callerUser) return json({ error: 'Not authenticated' }, 401);

    const admin = createClient(url, service);

    // 2) input
    const { id, left } = await req.json();
    if (!id || typeof left !== 'boolean') return json({ error: 'Missing person or action' }, 400);

    // 3) permission
    const { data: rows, error: profErr } = await admin
      .from('profiles')
      .select('*') // sso_revoked may not exist yet on this database
      .in('id', [callerUser.id, id]);
    if (profErr) return json({ error: profErr.message }, 400);
    const callerProfile = rows?.find((r: Profile) => r.id === callerUser.id);
    const target = rows?.find((r: Profile) => r.id === id);
    if (!callerProfile) return json({ error: 'Not authenticated' }, 401);
    if (!target) return json({ error: 'User not found' }, 404);
    if (!mayChange(callerProfile, target)) {
      return json({ error: callerProfile.id === target.id ? "You can't mark yourself as left" : "You can't change this person" }, 403);
    }

    // 4) sign-in first (blocked for ~100 years, or unblocked), then the profile
    //    Restoring someone Miaro Accounts has blocked leaves sign-in blocked: that access is given back there.
    const stayBlocked = left || target.sso_revoked === true;
    const { error: banErr } = await admin.auth.admin.updateUserById(id, { ban_duration: stayBlocked ? '876000h' : 'none' });
    if (banErr) return json({ error: banErr.message }, 400);
    const { error: rpcErr } = await admin.rpc('set_person_left', { p_target: id, p_by: callerUser.id, p_left: left });
    if (rpcErr) {
      // keep sign-in in step with the profile
      await admin.auth.admin.updateUserById(id, { ban_duration: left && target.sso_revoked !== true ? 'none' : '876000h' });
      return json({ error: rpcErr.message }, 400);
    }

    return json({ ok: true });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
