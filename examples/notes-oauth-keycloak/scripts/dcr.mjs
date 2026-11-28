// example: added. Turns Dynamic Client Registration off or on in the local
// Keycloak, so you can check how a client behaves when it cannot register
// itself and has to bring a pre-registered client ID.
//
//   npm run dcr            # prints whether DCR is on or off
//   npm run dcr -- off     # only pre-registered clients can sign in
//   npm run dcr -- on      # back to the realm file's setting
//
// "Off" empties the realm's Trusted Hosts registration policy, so Keycloak
// rejects every anonymous registration with 403. "On" restores the trusted
// hosts listed in keycloak/mcp-realm-realm.json. Clients that already
// registered keep working either way. `docker compose down` also resets it.
//
// Uses the Keycloak admin API with the dev admin account (admin/admin).
import { config } from 'dotenv';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

config({ quiet: true });

const POLICY_TYPE = 'org.keycloak.services.clientregistration.policy.ClientRegistrationPolicy';
const POLICY_NAME = 'Trusted Hosts';
const REALM_FILE = new URL('../keycloak/mcp-realm-realm.json', import.meta.url);

function keycloak() {
  const issuer = (process.env.OAUTH_ISSUER_URL ?? '').replace(/\/$/, '');
  const match = issuer.match(/^(.*)\/realms\/([^/]+)$/);
  if (!match) {
    throw new Error(
      `OAUTH_ISSUER_URL must look like http://host/realms/<realm>, got "${issuer}". ` +
        'Copy .env.example to .env.'
    );
  }
  return { base: match[1], realm: match[2] };
}

async function adminToken(base) {
  const response = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: process.env.KEYCLOAK_ADMIN_USER ?? 'admin',
      password: process.env.KEYCLOAK_ADMIN_PASSWORD ?? 'admin',
    }),
  });
  const body = await response.json();
  if (!response.ok) {
    throw new Error(`Admin sign-in failed (${response.status}): ${JSON.stringify(body)}`);
  }
  return body.access_token;
}

async function trustedHostsPolicy() {
  const { base, realm } = keycloak();
  const token = await adminToken(base);
  const url = `${base}/admin/realms/${realm}/components?type=${POLICY_TYPE}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`Listing registration policies failed (${response.status})`);

  const policy = (await response.json()).find(
    (component) => component.name === POLICY_NAME && component.subType === 'anonymous'
  );
  if (!policy) throw new Error(`The realm has no anonymous "${POLICY_NAME}" policy.`);
  return { base, realm, token, policy };
}

/** True when anonymous clients can register themselves. */
export async function isDcrOn() {
  const { policy } = await trustedHostsPolicy();
  return (policy.config['trusted-hosts'] ?? []).length > 0;
}

/** Turns anonymous Dynamic Client Registration on or off. */
export async function setDcr(on) {
  const { base, realm, token, policy } = await trustedHostsPolicy();

  let hosts = [];
  if (on) {
    const realmFile = JSON.parse(await readFile(REALM_FILE, 'utf8'));
    const committed = realmFile.components[POLICY_TYPE].find(
      (component) => component.name === POLICY_NAME && component.subType === 'anonymous'
    );
    hosts = committed.config['trusted-hosts'];
  }

  const response = await fetch(`${base}/admin/realms/${realm}/components/${policy.id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...policy, config: { ...policy.config, 'trusted-hosts': hosts } }),
  });
  if (!response.ok) throw new Error(`Updating "${POLICY_NAME}" failed (${response.status})`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = process.argv[2];
  try {
    if (arg === 'on' || arg === 'off') await setDcr(arg === 'on');
    else if (arg !== undefined) throw new Error(`Usage: npm run dcr -- [on|off], got "${arg}"`);
    console.log(`Dynamic Client Registration is ${(await isDcrOn()) ? 'on' : 'off'}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
