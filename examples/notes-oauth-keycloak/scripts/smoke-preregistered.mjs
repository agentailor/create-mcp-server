// example: added. Checks that the server works when pre-registration is the
// only way in: Dynamic Client Registration is turned off, and clients sign in
// with a client ID (and, for the confidential client, a secret) they were given.
//
//   docker compose up -d --wait && npm run build && npm start   # in one terminal
//   npm run smoke:preregistered                                 # in another
//
// It signs in the way a real client does - the authorization code flow with
// PKCE - but fills in Keycloak's login form itself instead of opening a
// browser. DCR is switched back to its previous state when the run ends.
// Exits non-zero on the first failed check.
import { config } from 'dotenv';
import { createHash, randomBytes } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { isDcrOn, setDcr } from './dcr.mjs';

config({ quiet: true });

const SERVER = process.env.MCP_SERVER_URL ?? `http://localhost:${process.env.PORT ?? 3000}`;
const ISSUER = (process.env.OAUTH_ISSUER_URL ?? '').replace(/\/$/, '');

// Loopback redirect, as native clients use. Nothing listens on it: the code is
// read from the redirect Keycloak sends back, before any browser would follow it.
const REDIRECT_URI = 'http://127.0.0.1:53682/callback';

const CONFIDENTIAL = { id: 'mcp-confidential-client', secret: 'mcp-confidential-secret' };
const PUBLIC = { id: 'mcp-server-client' };

function check(condition, message) {
  if (!condition) {
    console.error(`FAIL  ${message}`);
    process.exitCode = 1;
    throw new Error(message);
  }
  console.log(`ok    ${message}`);
}

const base64url = (buffer) => buffer.toString('base64url');

/**
 * Signs a user in through Keycloak's login form and returns the authorization
 * code. Cookies are carried by hand because Node's fetch has no cookie jar.
 */
async function authorize(clientId, username, password = username) {
  const verifier = base64url(randomBytes(32));
  const state = base64url(randomBytes(16));
  const url = new URL(`${ISSUER}/protocol/openid-connect/auth`);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'openid mcp:tools',
    state,
    code_challenge: base64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  }).toString();

  const page = await fetch(url, { redirect: 'manual' });
  if (page.status !== 200) {
    throw new Error(`The authorize request failed (${page.status}) for ${clientId}`);
  }
  const cookies = page.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');
  const action = (await page.text()).match(/<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/);
  if (!action) throw new Error('No login form on the Keycloak sign-in page');

  const login = await fetch(action[1].replaceAll('&amp;', '&'), {
    method: 'POST',
    redirect: 'manual',
    headers: { Cookie: cookies, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username, password, credentialId: '' }),
  });
  const location = login.headers.get('location') ?? '';
  if (login.status !== 302 || !location.startsWith(REDIRECT_URI)) {
    throw new Error(`Sign-in did not redirect back to the client (${login.status})`);
  }

  const redirect = new URL(location);
  if (redirect.searchParams.get('state') !== state) throw new Error('state did not round-trip');
  return { code: redirect.searchParams.get('code'), verifier };
}

/** Exchanges a code for tokens. Pass a secret to authenticate as a confidential client. */
async function exchange(clientId, { code, verifier }, secret) {
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (secret !== undefined) {
    headers.Authorization = `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`;
  }
  return fetch(`${ISSUER}/protocol/openid-connect/token`, {
    method: 'POST',
    headers,
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: verifier,
      ...(secret === undefined ? { client_id: clientId } : {}),
    }),
  });
}

async function whoami(accessToken) {
  const client = new Client({ name: 'smoke-preregistered', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${SERVER}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    })
  );
  const result = await client.callTool({ name: 'whoami', arguments: {} });
  await client.close();
  return JSON.parse(result.content[0].text);
}

const dcrWasOn = await isDcrOn();
try {
  // 1. With DCR off, a client that tries to register itself is refused. This is
  // what a client with no pre-registered fallback runs into.
  await setDcr(false);
  const registration = await fetch(`${ISSUER}/clients-registrations/openid-connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'smoke', redirect_uris: [REDIRECT_URI] }),
  });
  check(registration.status === 403, 'with DCR off, a client cannot register itself (403)');

  // 2. The confidential client signs in with its client ID and secret, and the
  // server accepts the token it gets.
  const confidential = await exchange(
    CONFIDENTIAL.id,
    await authorize(CONFIDENTIAL.id, 'alice'),
    CONFIDENTIAL.secret
  );
  check(confidential.ok, `${CONFIDENTIAL.id} exchanges its code using its secret`);
  const asConfidential = await whoami((await confidential.json()).access_token);
  check(
    asConfidential.user === 'alice' && asConfidential.client === CONFIDENTIAL.id,
    `the server sees alice signed in through ${CONFIDENTIAL.id}`
  );
  check(asConfidential.scopes.includes('mcp:tools'), 'its token carries the mcp:tools scope');

  // 3. The secret is what makes it confidential: a wrong one is refused.
  const wrongSecret = await exchange(
    CONFIDENTIAL.id,
    await authorize(CONFIDENTIAL.id, 'alice'),
    'not-the-secret'
  );
  check(wrongSecret.status === 401, 'a wrong client secret is refused (401)');

  // 4. The public pre-registered client (no secret, PKCE only) still works too.
  const publicClient = await exchange(PUBLIC.id, await authorize(PUBLIC.id, 'bob'));
  check(publicClient.ok, `${PUBLIC.id} exchanges its code with PKCE and no secret`);
  const asPublic = await whoami((await publicClient.json()).access_token);
  check(
    asPublic.user === 'bob' && asPublic.client === PUBLIC.id,
    `the server sees bob signed in through ${PUBLIC.id}`
  );

  console.log('\nAll checks passed.');
} catch (error) {
  if (!process.exitCode) {
    console.error(`FAIL  ${error.message}`);
    process.exitCode = 1;
  }
} finally {
  await setDcr(dcrWasOn);
}
