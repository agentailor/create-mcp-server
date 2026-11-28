# OAuth Setup Guide

This guide explains how OAuth authentication works in MCP servers created with the `--oauth` option.

## How Authentication Works

This server uses **standard OIDC (OpenID Connect)** for authentication. The process may need adaptation based on your OAuth provider.

## Server Requirements

The MCP server needs two environment variables:

| Variable           | Required | Description                    |
| ------------------ | -------- | ------------------------------ |
| `OAUTH_ISSUER_URL` | Yes      | Your OIDC provider's base URL  |
| `OAUTH_AUDIENCE`   | No       | Expected `aud` claim in tokens |

## What Happens at Startup

1. Server fetches OIDC discovery document from `{OAUTH_ISSUER_URL}/.well-known/openid-configuration`
2. Extracts `authorization_endpoint`, `token_endpoint`, and `jwks_uri`
3. Creates a JWKS verifier using the provider's public signing keys
4. Exposes OAuth metadata at `/.well-known/oauth-protected-resource` for MCP clients

If the discovery document or JWKS endpoint is unreachable, the server will fail to start with a descriptive error.

## Token Validation Process

When a client sends a request with `Authorization: Bearer <token>`:

1. Server verifies the token is a **JWT** (three base64-encoded parts separated by dots)
2. Validates the signature using the provider's public keys (JWKS)
3. Checks the `iss` (issuer) claim matches `OAUTH_ISSUER_URL`
4. Checks the `aud` (audience) claim if `OAUTH_AUDIENCE` is configured
5. Verifies the token has not expired (`exp` claim)

If any step fails, the verifier throws an `OAuthError` with code `invalid_token`. The
server answers **`401`** with a `WWW-Authenticate: Bearer` challenge that points at the
protected resource metadata, so clients know to re-authenticate.

The response body deliberately says only `"Token verification failed"` — it does not
reveal whether the signature, issuer, audience, or expiry was at fault. **The specific
reason is written to the server log** as `[auth] JWT verification failed: <reason>`, so
check there when debugging a rejected token.

## Provider Requirements

Your OIDC provider must:

- Support OIDC discovery (`/.well-known/openid-configuration`)
- Expose a JWKS endpoint with public signing keys
- Issue **JWT access tokens** (not opaque tokens)
- Sign tokens with keys available in the JWKS

## Adapting to Your Provider

Different providers may require additional configuration:

- **Creating an "API" or "Resource Server"** - Some providers (like Auth0) only issue JWT access tokens when an audience/API is configured
- **Configuring an `audience` parameter** - Clients may need to include this when requesting tokens
- **Pre-registering OAuth clients** - If your provider doesn't support Dynamic Client Registration (DCR), or you turn it off, clients must be registered by hand. See [Pre-registered clients](#pre-registered-clients).

Consult your provider's documentation to configure these settings.

## How Clients Get a Client ID

Before an MCP client can sign a user in, your provider has to know the client. There are two common ways in:

- **Dynamic Client Registration (DCR).** The client registers itself with the provider the first time it connects, then signs in with the client ID it was issued. Nothing to set up per client, but the provider has to allow anonymous registration, and many organisations turn that off.
- **Pre-registration.** You create the client in the provider yourself and give its client ID (and secret, if it has one) to whoever configures the MCP client. This is the only way in when DCR is off, and the usual way for production.

**The server is the same either way.** It never sees how a client got its ID: it only validates the access token against `OAUTH_ISSUER_URL`. Everything in this section is provider and client configuration, and nothing in the generated code changes.

## Pre-registered Clients

### Public or confidential

| Kind             | Authenticates with                          | Use it for                                                                  |
| ---------------- | ------------------------------------------- | --------------------------------------------------------------------------- |
| **Public**       | Client ID + PKCE                            | Desktop and CLI apps (VS Code, Cursor), which cannot keep a secret private. |
| **Confidential** | Client ID + client secret + PKCE            | Clients that run on a server they control, such as a hosted agent.         |

Both use the authorization code flow with PKCE, which MCP requires. A confidential client adds a secret on top, so a stolen code is useless without it. Never give a secret to a desktop app: anyone with the app can read it.

### What the client needs

Whoever configures the MCP client needs four things from you:

| Setting       | Where it comes from                                                                                   |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| Client ID     | The client you created in the provider.                                                               |
| Client secret | Confidential clients only. Treat it like a password.                                                  |
| Scope         | `mcp:tools` — what the server advertises in `/.well-known/oauth-protected-resource`.                  |
| Redirect URI  | Set by the MCP client, not by you. Register it on the provider's client, or sign-in fails.            |

### Redirect URIs

The provider only sends the user back to redirect URIs registered on the client, so these have to match what the MCP client uses. Some common ones:

| Client                          | Redirect URI                                                     |
| ------------------------------- | ---------------------------------------------------------------- |
| VS Code                         | `https://vscode.dev/redirect`, and loopback (`http://127.0.0.1:*`) |
| Cursor                          | `cursor://anysphere.cursor-mcp/oauth/callback`                   |
| CLI and desktop clients         | Loopback on a port they pick: `http://127.0.0.1:*`, `http://localhost:*` |

Clients change these between versions, so check the client's own docs when sign-in fails with "invalid redirect URI". Wildcard ports for loopback are a provider feature (Keycloak supports them); some providers need each port listed.

### The scope must match

The generated server advertises `mcp:tools` (`scopesSupported` in `src/auth.ts`) but ships with `requiredScopes: []`, so by default it accepts any valid token from the issuer. To require the scope, set it in `src/auth.ts`:

```ts
export const authMiddleware = requireBearerAuth({
  verifier: tokenVerifier,
  requiredScopes: ['mcp:tools'],
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpServerUrl),
});
```

Once it is required, three things have to line up, or every request gets a `403 insufficient_scope`:

1. The provider defines a scope named `mcp:tools`.
2. The pre-registered client is allowed to request it. In Keycloak, add it to the client's default client scopes.
3. The provider writes it into the token's `scope` claim. In Keycloak, turn on "Include in token scope" for the client scope.

### Trying it locally

[`examples/notes-oauth-keycloak`](../examples/notes-oauth-keycloak) has both kinds of pre-registered client in its realm, plus a switch to turn DCR off:

```bash
npm run dcr -- off            # only pre-registered clients can sign in now
npm run smoke:preregistered   # signs in with each kind and calls the server
npm run dcr -- on
```

With DCR off, a client that can only register itself fails at sign-in, and one configured with a client ID connects. That is the quickest way to check how your own client behaves.

## Testing Your Setup

1. Start your MCP server:
   ```bash
   npm run dev
   ```

2. Check the OAuth metadata endpoint:
   ```bash
   curl http://localhost:3000/.well-known/oauth-protected-resource
   ```

3. Make an authenticated request with a valid token:
   ```bash
   curl -X POST http://localhost:3000/mcp \
     -H "Content-Type: application/json" \
     -H "Authorization: Bearer YOUR_ACCESS_TOKEN" \
     -d '{"jsonrpc":"2.0","method":"initialize","params":{"protocolVersion":"2026-07-28","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}},"id":1}'
   ```

## Troubleshooting

A rejected token always returns the same `401` body, so diagnose from the **server log**
line `[auth] JWT verification failed: <reason>`. The `<reason>` comes from `jose` — for
example `signature verification failed`, `"exp" claim timestamp check failed`, or
`unexpected "iss" claim value`. The sections below are keyed on that reason.

### "Token is not a valid JWT format"

Your provider is returning opaque tokens instead of JWTs. Opaque tokens are short random strings that cannot be validated locally.

**Solution**: Configure your provider to issue JWT access tokens. This often requires:
- Creating an API/Resource Server in your provider's dashboard
- Including the `audience` parameter when requesting tokens

### "Failed to fetch OIDC discovery document"

The server cannot reach your OAuth provider's discovery endpoint.

**Check**:
- `OAUTH_ISSUER_URL` is correct
- The URL `{OAUTH_ISSUER_URL}/.well-known/openid-configuration` is accessible
- Your OAuth provider is running
- Network/firewall settings allow the connection

### "Failed to fetch JWKS"

The server cannot reach your provider's public key endpoint.

**Check**:
- The JWKS URI from the discovery document is accessible
- Network/firewall settings allow the connection

### "Token validation failed: issuer mismatch"

The `iss` claim in the token doesn't match `OAUTH_ISSUER_URL`.

**Check**:
- Some providers include a trailing slash, others don't
- Try adjusting `OAUTH_ISSUER_URL` to match exactly what the provider puts in tokens

### "Token validation failed: audience mismatch"

The `aud` claim in the token doesn't match `OAUTH_AUDIENCE`.

**Check**:
- The audience value configured in your provider
- If you don't need audience validation, remove `OAUTH_AUDIENCE` from your environment

### "Token expired"

The token's `exp` claim is in the past.

**Solution**: Request a new token from your OAuth provider.


## Resources

- [MCP Authorization](https://modelcontextprotocol.io/docs/tutorials/security/authorization)
- [OpenID Connect (OIDC) Discovery](https://openid.net/specs/openid-connect-discovery-1_0.html)