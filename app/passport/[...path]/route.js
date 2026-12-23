/* Miaro Accounts calls this app's own address; the work happens in the passport
   Edge Function, the only place with the database key and the shared secret.
   The body and the signature headers go through exactly as received. */
import { publicEnv } from '@/env.public.js';

export const dynamic = 'force-dynamic';

const ALLOWED = /^(users|users\/[^/]+\/revoke|sso|exchange)$/;
const NO_STORE = { 'Cache-Control': 'no-store' };

const json = (status, error) => Response.json({ error }, { status, headers: NO_STORE });

/* what a person sees when a login link can't be used */
function page(status, message) {
  const safe = String(message).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Sign in</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui,sans-serif;background:#f6f7f9;color:#1c2430}main{max-width:380px;margin:20px;padding:28px;background:#fff;border:1px solid #e3e6eb;border-radius:12px;text-align:center}h1{font-size:17px;margin:0 0 8px}p{margin:0 0 18px;color:#5a6472}a{color:#1c2430;font-weight:600}</style></head>
<body><main><h1>${status === 403 ? 'No access' : 'Couldn’t sign you in'}</h1><p>${safe}</p><a href="/">Go to the sign-in page</a></main></body></html>`,
    { status, headers: { ...NO_STORE, 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

async function pass(req, { params }) {
  const path = (await params).path.map(encodeURIComponent).join('/');
  if (!ALLOWED.test(path)) return json(404, 'Not found');
  const isLogin = path === 'sso';
  const base = publicEnv('SUPABASE_URL');
  if (!base) return json(503, 'Not set up');

  const headers = {};
  for (const h of ['content-type', 'x-passport-timestamp', 'x-passport-signature']) {
    const v = req.headers.get(h);
    if (v) headers[h] = v;
  }
  let res;
  try {
    res = await fetch(`${base}/functions/v1/passport/${path}${new URL(req.url).search}`, {
      method: req.method,
      headers,
      body: req.method === 'POST' ? await req.arrayBuffer() : undefined,
      redirect: 'manual',
      cache: 'no-store',
      signal: AbortSignal.timeout(9000), // Miaro Accounts waits 10 seconds
    });
  } catch {
    return isLogin ? page(502, 'The sign-in service didn’t answer. Please try again from Miaro Accounts.') : json(502, 'No answer');
  }
  const to = res.headers.get('location');
  if (res.status === 302 && to?.startsWith('/#sso_code=')) {
    return new Response(null, { status: 302, headers: { ...NO_STORE, Location: to } });
  }
  const text = await res.text();
  if (isLogin) {
    let message = 'Something went wrong. Please try again from Miaro Accounts.';
    try { message = JSON.parse(text).error || message; } catch { /* keep the general message */ }
    return page(res.status, message);
  }
  return new Response(text, { status: res.status, headers: { ...NO_STORE, 'Content-Type': 'application/json' } });
}

export const GET = pass;
export const POST = pass;
