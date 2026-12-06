// Liquid Money — 100% Stateless, Zero-Storage Bank Sync Relay (Cloudflare Workers Free Tier: $0/mo)
// Strictly forwards requests ONLY to official Plaid & SimpleFIN endpoints so phone/browser PWAs
// can complete live bank logins without CORS blocks. Stores ZERO data, ZERO credentials, ZERO logs.

const ALLOWED_HOST_SUFFIXES = [
  '.plaid.com',
  '.simplefin.org',
];

function isAllowedTarget(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_HOST_SUFFIXES.some((s) => host === s.slice(1) || host.endsWith(s));
  } catch {
    return false;
  }
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  };
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '*';
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ status: 'ok', relay: 'Liquid Money Stateless Bank Relay' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
      });
    }

    try {
      const { url, method = 'GET', headers = {}, body } = await request.json();
      if (!isAllowedTarget(url)) {
        return new Response(
          JSON.stringify({ error: 'Target host is not in the Plaid/SimpleFIN allowlist.' }),
          { status: 403, headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) } }
        );
      }

      const forwardHeaders = new Headers();
      for (const [k, v] of Object.entries(headers || {})) {
        const lk = k.toLowerCase();
        if (lk === 'authorization' || lk === 'content-type' || lk === 'accept') {
          forwardHeaders.set(k, String(v));
        }
      }

      const upstream = await fetch(url, {
        method,
        headers: forwardHeaders,
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
      });

      const respText = await upstream.text();
      return new Response(respText, {
        status: upstream.status,
        headers: {
          'Content-Type': upstream.headers.get('Content-Type') || 'application/json',
          ...corsHeaders(origin),
        },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err?.message || 'Relay request failed' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
      });
    }
  },
};
