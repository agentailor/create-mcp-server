# @agentailor/create-mcp-server

A CLI tool to scaffold new MCP (Model Context Protocol) server projects.

Working notes for anyone — human or coding agent — changing this repo. The [README](README.md) covers using the CLI; this file covers the invariants that are not obvious from the code.

## Project Structure

```
create-mcp-server/
├── src/
│   ├── index.ts                    # CLI entry point
│   ├── cli.ts                      # CLI argument parsing (Commander.js)
│   ├── cli.test.ts                 # Tests for CLI argument parsing
│   ├── skills.ts                   # Copies the vendored tool-design skill
│   ├── skills.test.ts              # Tests for the skill copy
│   ├── assets/                     # Non-TS files copied into dist/ at build
│   │   └── skills/tool-design/     # Vendored skill (verbatim from upstream)
│   ├── interactive.ts              # Interactive prompt flow (prompts library)
│   ├── project-generator.ts        # Shared project generation logic
│   ├── project-generator.test.ts   # Tests for which files get written
│   └── templates/
│       ├── common/                 # Shared template files
│       │   ├── package.json.ts     # package.json template (transport-aware)
│       │   ├── tsconfig.json.ts    # tsconfig.json template
│       │   ├── gitignore.ts        # .gitignore template
│       │   ├── pnpm-workspace.yaml.ts # pnpm-workspace.yaml template (pnpm only)
│       │   ├── env.example.ts      # .env.example template
│       │   ├── agents.md.ts        # AGENTS.md template (per-variant guidance)
│       │   ├── agents.md.test.ts   # Tests for the AGENTS.md template
│       │   └── templates.test.ts   # Tests for common templates
│       ├── deployment/             # Deployment configuration templates
│       │   ├── dockerfile.ts       # Dockerfile template
│       │   ├── dockerignore.ts     # .dockerignore template
│       │   ├── index.ts            # Barrel exports
│       │   └── templates.test.ts   # Tests for deployment templates
│       └── sdk/                    # Official MCP SDK v2 templates
│           ├── http/               # HTTP transport template + shared primitives
│           │   ├── server.ts       # Composition root (registers the primitives)
│           │   ├── tools.ts        # Tool definitions template
│           │   ├── prompts.ts      # Prompt definitions template
│           │   ├── resources.ts    # Resource definitions template
│           │   ├── store.ts        # notes-store.ts template (no MCP imports)
│           │   ├── store-test.ts   # notes-store.test.ts template
│           │   ├── server-test.ts  # server.test.ts template
│           │   ├── index.ts        # getIndexTemplate (createMcpHandler + toNodeHandler)
│           │   ├── readme.ts       # README.md template (OAuth-aware)
│           │   ├── auth.ts         # OAuth authentication template
│           │   ├── auth.test.ts    # Tests for auth template
│           │   └── templates.test.ts
│           └── stdio/              # stdio transport template
│               ├── server.ts       # Re-exports from http
│               ├── index.ts        # Barrel export + getIndexTemplate (serveStdio)
│               ├── readme.ts       # README.md template (for local clients)
│               └── templates.test.ts
├── vitest.config.ts                # Scopes the test run; excludes generated/
├── dist/                           # Compiled output (generated)
├── docs/
│   └── oauth-setup.md              # OAuth setup guide for various providers
├── examples/                       # Runnable, end-to-end servers built with the CLI
│   └── notes-oauth-keycloak/       # --oauth + Keycloak via docker compose, per-user notes
├── official-examples/              # Reference MCP server examples
├── package.json
├── tsconfig.json
└── README.md
```

## Development

```bash
# Install dependencies
npm install

# Build
npm run build

# Test locally (interactive mode)
node dist/index.js

# Test locally (CLI mode)
node dist/index.js --name=test-server
node dist/index.js --name=test-server --package-manager=pnpm --stdio

# Run tests
npm test
npm run test:watch

# Lint
npm run lint
npm run lint:fix

# Format
npm run format
npm run format:check
```

## Template dependencies

Versions emitted into generated projects are hardcoded in `src/templates/common/package.json.ts` and refreshed by `npm run update-template-deps` (`scripts/update-template-deps.mjs`), which resolves `latest` for every entry in `TEMPLATE_PACKAGES`.

Things to know before editing that list:

- **`@modelcontextprotocol/sdk` is deliberately absent.** No template declares it any more — templates use the split v2 packages. Do not add it back, and never point it at `2.x`: the v2 packages are a different package line, and the v1 monolith's own `latest` is still `1.x`.
- **`hono` stays on 4.** `@modelcontextprotocol/node` depends on `hono` `^4`, so a generated project on 5 would carry two copies. Generated HTTP projects declare it even though no template code imports it.
- **`@modelcontextprotocol/inspector` is held at `~2.13.0`.** From 2.14 it requires Node `^22.23.4 || ^24.22.1 || >=26.12.1`, above the floor below. The tilde matters: Yarn refuses a package whose `engines` do not match, so a caret would break installs on older Node versions.
- **Holds live in `HELD_PACKAGES`** in the update script, each with its reason. A run updates a held package only inside its range and prints `[HELD ...]` with the version it is skipping. Remove the entry when the reason goes away.
- **Major bumps are flagged, not blocked.** The script tags any bump that crosses a major with `[MAJOR]` and repeats it in an end-of-run summary. Treat that as a required step, not a warning: generate each variant and run install + build before merging.
- **The script only matches versions written as `^X.Y.Z` or `~X.Y.Z`.** An exactly-pinned version is invisible to it and will rot silently, so write new entries with the caret (or a tilde, for a held package).

Generated projects declare `engines: { node: '>=22.19.0' }`. That floor comes from `@modelcontextprotocol/inspector` 2.13 (vitest 5 alone needs `^22.12.0`); the SDK v2 packages only need `>=20`. Node 20 is end-of-life, so it is kept rather than dropping the inspector. Re-check it when either package bumps its own engine field — a test pins the value.

Generated projects are on **TypeScript 7** (the Go-native compiler); this repo stays on TypeScript 6 because typescript-eslint only supports versions below 6.1, and linting crashes on 7.

### pnpm build scripts

pnpm 11+ fails the install with `ERR_PNPM_IGNORED_BUILDS` when a dependency has a build script the project has not decided on. pnpm projects therefore get a `pnpm-workspace.yaml` (`src/templates/common/pnpm-workspace.yaml.ts`); npm and yarn projects do not.

- **The Inspector is denied (`false`), not allowed.** Its postinstall installs its client packages in a source checkout and exits straight away under `node_modules`, so skipping it loses nothing. Re-check `scripts/install-clients.mjs` if an Inspector major changes it.
- **Decide per package.** Do not set `strictDepBuilds: false` or `dangerouslyAllowAllBuilds`: they turn the check off for the user's own dependencies too. If a new template dependency has a build script, add an entry for it.
- **It has to be this file.** pnpm no longer reads the `pnpm` field in `package.json`, and `allowBuilds` replaced `onlyBuiltDependencies` and `ignoredBuiltDependencies`.
- **`packages: ['.']` is for pnpm 9**, which refuses to install when the file exists without a `packages` field. Later versions don't need it and behave the same with it.
- **The Dockerfile copies it before installing, in both stages.** Without it the builder's `pnpm install` fails.

### dotenv

Generated projects use dotenv 18, which logs a summary line on load (`quiet` defaults to `false`). It writes to stderr, so it cannot corrupt the MCP protocol stream, but templates still call `config({ quiet: true })` explicitly rather than importing `dotenv/config`.

Two rules follow from that:

- **`auth.ts` loads the env itself.** ES imports are hoisted, so `auth.ts` is evaluated before `index.ts` runs `config()`. Without its own load, its module-scope `CONFIG` reads empty values and OAuth breaks silently. Keep the `config()` call above `CONFIG`.
- **The stdio template must never load dotenv.** stdout is the protocol channel there. A test asserts the emitted index contains no `dotenv`.

## Generated project tests

Every generated project ships a working test setup. Two layers, from
`src/templates/sdk/http/store-test.ts` and `server-test.ts`:

- **`notes-store.test.ts`** exercises the store with no MCP involved — fast, no transport.
- **`server.test.ts`** drives a real `Client` over `InMemoryTransport.createLinkedPair()` and asserts on the **parsed tool payload**, which is the surface an agent actually reads. A tool can be internally correct and still return something misleading.

**Keep the emitted suite small and exemplary.** It is a template people copy, so its size sets an expectation. Every test must pin something a tool's *description* promises and nothing else checks — truncation signalled, errors actionable, an unknown filter distinguishable from an empty result. Do not add tests that exercise the example's own data structures: a test that a `Map` stores things teaches nothing about tool design and inflates what a reader thinks is required. Eleven tests is the current budget, and adding one should mean retiring one. It went from nine to eleven for `delete_note`: its two tests pin the elicitation outcomes (only an explicit yes deletes; a client that cannot ask is told so), which nothing else checks. The safe-to-repeat test replaced the store's unknown-tag test, which `server.test.ts` already covered.

Notes for editing these:

- **No `vitest.config.ts` is emitted, and none is needed.** Vitest discovers `src/**/*.test.ts` and handles TypeScript out of the box.
- **`tsconfig.json` excludes `src/**/*.test.ts`.** Without it the tests compile into `dist/` and ship in the Docker production image. `getTsconfigTemplate()` always emits the exclusion.
- **The emitted test code avoids template literals entirely**, using string concatenation instead. Nesting a template literal inside the template literal that generates it needs `\\\`` and `\\\${`, and getting that wrong emits a stray backslash that fails to parse. A test asserts no escaped template-literal syntax reaches the output.
- **`@modelcontextprotocol/client` must track `@modelcontextprotocol/server`'s major.** Both are in `TEMPLATE_PACKAGES`, but the update script cannot enforce the pairing — check it whenever a major is flagged.

## Elicitation (`delete_note`)

`delete_note` asks the user to confirm before deleting. It is the template's only use of elicitation, and the behaviour below was checked against SDK 2.4 over in-memory, HTTP and stdio transports.

- **It uses the 2026-07-28 input-required return**, not the deprecated `ctx.mcpReq.elicitInput`. The handler returns `inputRequired({ inputRequests: { confirm: inputRequired.elicit(...) } })`; the client asks the user and re-calls the tool with the answer in `ctx.mcpReq.inputResponses`. The SDK's legacy shim (`inputRequired.legacyShim`, on by default) turns the same return into a 2025 `elicitation/create` request on connections that can carry one — stdio and the in-memory test transport.
- **2025-era clients over HTTP can never be asked.** `createMcpHandler`'s `legacy: 'stateless'` builds a fresh server per request, so the shim has no connection to send on. `getClientCapabilities()` returns `undefined` there, and the tool reports that the user could not be asked.
- **The capability check is required.** On a 2026 request, returning `inputRequired` to a client without `elicitation` is a `-32021` protocol error, not a tool result. `canAskUser()` reads the request's `_meta` envelope first (`ctx.mcpReq.envelope[CLIENT_CAPABILITIES_META_KEY]`), then falls back to `server.server.getClientCapabilities()`. Both are needed: on stdio a 2026 client never sends `initialize`, so the long-lived server has no connection-level capabilities and only the envelope says the client can elicit. (On HTTP `getClientCapabilities()` happens to reflect the envelope, because the server is fresh per request; don't rely on that.)
- **Every non-yes outcome is `deleted: false` with a reason**, not `isError`: declining is a valid answer, not a failure. Accept-with-keep, decline, cancel and an answer that fails validation each get their own reason.
- **The choice field is `oneOf` with `const` + `title`**, the spec's labelled single-select. It is written as a wire-ready JSON Schema, because zod's `z.enum` converts to a bare `enum` with no labels. The answer is validated separately with `acceptedContent(..., ConfirmAnswer)`.

## Safe to repeat (`create_note`, `delete_note`)

The template follows the tool-design skill's "Tools With Effects" rule: calling a tool twice must be harmless.

- **There is no replay guard, on purpose.** An MCP server does not see the client's tool call id unless the client sends it, so every repeat is treated as a second call by the agent, and the reply has to settle it. Do not add an idempotency-key parameter: the model would fill it in, and would invent a new key or reuse an old one.
- **`create_note` returns a `status`.** `created` carries the note; `possible_duplicate` means an identical note (title, body, tags in any order) was saved within `DUPLICATE_WINDOW_MS`, so nothing new was saved and `earlier` holds the first one. `confirm_repeat: true` saves a second copy. It prevents a mistake; it is not a permission.
- **A repeated `delete_note` returns `deleted: true`**, without asking the user again. The store remembers deleted ids (`wasDeleted`) so this can be told apart from an id that never existed, which stays an `isError`.
- **There is no `unknown` status**, because an in-memory store cannot time out. The generated `AGENTS.md` covers it for real backends.
- **Every tool sets `annotations`.** MCP treats an unannotated tool as potentially destructive, reads included. A test checks that the counts match.
- **The Keycloak example scopes both checks by owner.** Otherwise a duplicate or "already deleted" reply would reveal another user's notes. Its smoke test checks this.

## Generated AGENTS.md

`src/templates/common/agents.md.ts` writes an `AGENTS.md` into every generated
project. It is **not** a second README: the README says how to run the project,
this says what someone changing it will otherwise get wrong.

**It must stay example-agnostic.** The shipped notes example is meant to be
deleted once real tools exist, but `AGENTS.md` stays — so anything naming
`notes-store`, `list_notes` and friends rots the moment the example goes. The
guidance uses a neutral illustration (`list_invoices`) instead, and a test
asserts no example-specific name reaches the output.

It branches per variant, and the branching is the point:

- **HTTP** gets the per-request factory warning (state belongs at module scope).
- **stdio** gets the stdout rule instead, since the factory warning does not apply.
- **OAuth** adds the `OAuthError`-not-`Error` rule.

Every variant also carries the tool-design guidance and a section on organizing
tools as they grow — flat files, then `src/tools/` per tool, then feature
folders. The scaffold ships the flat layout because it suits a handful of tools;
the advice on outgrowing it belongs here rather than in a directory structure
the example has not earned.

Keep this file honest: if the templates change what they emit, this changes too.

## The tool-design skill

Generated projects get Agentailor's [tool-design](https://github.com/agentailor/skills)
skill at `.agents/skills/tool-design/`, unless `--no-skills` is passed.

**`.agents/`, not `.claude/`.** The ecosystem is converging on tool-agnostic
locations, the same way `AGENTS.md` replaced `CLAUDE.md`. Agents that only look
in `.claude/` today are expected to follow. The directory is a single constant,
`SKILLS_DIR` in `src/skills.ts`, so moving it again is a one-line change.

**It is vendored, not fetched.** The markdown files live in
`src/assets/skills/tool-design/` and are copied verbatim into the project by
`src/skills.ts`. That keeps scaffolding offline and instant, and means a given
version of this CLI always emits a known version of the skill rather than
whatever upstream happens to be that day.

The trade is that the vendored copy ages. Generated projects are told so, and
given `npx skills update -p -y` to pull a newer one — their choice to run, not
something the scaffold does for them.

Two mechanics to know:

- **`tsc` does not copy markdown.** `npm run build` runs `scripts/copy-assets.mjs`
  after it, which mirrors `src/assets` into `dist/assets`. `files: ["dist"]`
  then carries them into the published package. If assets ever go missing from a
  release, that script is the first place to look.
- **The vendored files are excluded from formatting and normalisation.**
  `.gitattributes` marks `src/assets/**` as binary (`-text`) so checkout does not
  rewrite line endings, and `.prettierignore` excludes `src/assets/` so
  `format:check` does not try to reformat someone else's markdown. Both are
  required: without the second, CI fails on files it should never touch. A
  test asserts the frontmatter survives.

### Refreshing the vendored skill

When the skill changes upstream, re-run the skills CLI into a scratch directory
and copy the result over `src/assets/skills/tool-design/`:

```bash
cd $(mktemp -d)
npx -y skills@latest add agentailor/skills --skill tool-design -a universal -y
cp -r .agents/skills/tool-design <repo>/src/assets/skills/
```

Then `git diff` to review what changed before committing. Two notes on that
command: `-a universal` is what writes to `.agents/` rather than a tool-specific
directory, and an unrecognised slug is rejected while the CLI still exits 0 and
writes nothing — so check the files landed rather than trusting the exit code.

`.agents/` is deliberately **not** in the generated `.gitignore`: the skill is
meant to be committed so the whole team gets the same copy.

### When the skill is absent

The generated README and `AGENTS.md` both have a skill section, and it must
describe what is on disk. `project-generator.ts` therefore copies the skill
**before** rendering any template and passes `withSkills: skillCopied` — the
copy's actual outcome, not the flag, so a failed copy is covered too. Without
the skill, both docs link upstream (`SKILL_URL`) and give `SKILLS_ADD_COMMAND`
instead of pointing at `.agents/`. That command omits `-a universal` on purpose:
whoever opted out gets to pick the agent. The README section lives in
`src/templates/common/skill-readme.ts`, shared by both transports.

## Examples

`examples/` holds complete servers built with the CLI, one folder per example, indexed in `examples/README.md`. They are not part of the published package (`files` is `dist` only) and the root `lint`, `format`, `tsc` and `test` scripts do not touch them.

- **Start from unmodified CLI output.** Scaffold with a pinned CLI version, commit that output as-is, then add the example's changes in later commits. Mark each change in code with an `// example:` comment and list it in the example's README, so readers can see what the CLI gives them and what they add themselves.
- **Each example runs on its own.** Its own `package.json`, lockfile, tests and README. Anything external it needs (Keycloak, a database) comes from a `docker-compose.yml` in the example, set up from files, never from manual console steps.
- **CI runs them end to end.** `.github/workflows/examples.yml` runs on changes to `examples/**` and `src/templates/**`, so a template change that breaks an example fails on the same PR. When that happens, update the example to match the template (or re-scaffold) rather than letting it pin old behavior.
- **notes-oauth-keycloak:** the realm file must be named `<realm>-realm.json` or Keycloak refuses the import. The compose network has a fixed subnet because host requests reach Keycloak from the bridge gateway, which the realm's Trusted Hosts registration policy must list.
  - **Pre-registered clients use one realm, not two.** `mcp-server-client` (public) and `mcp-confidential-client` (client ID + dev-only secret, committed on purpose) cover clients that bring their own ID. Dynamic Client Registration is switched off at runtime rather than through a second realm file, which would be a 27 KB copy to keep in sync and a second issuer.
  - **`npm run dcr -- off|on` (`scripts/dcr.mjs`) works through the Trusted Hosts policy.** "Off" empties its `trusted-hosts` list through the admin API (dev `admin`/`admin`), so Keycloak refuses every anonymous registration with `403`. "On" restores the list **from the realm file**, so the committed file stays the source of truth: change trusted hosts there, never only in a running Keycloak. Clients that registered earlier keep working either way.
  - **`npm run smoke:preregistered` restores DCR in a `finally`.** It records the state, turns DCR off, and puts it back even when a check fails, so a red run never leaves a developer's Keycloak refusing registrations. Keep that if you add checks.
  - **Its sign-in is the real authorization code + PKCE flow, without a browser.** It fetches Keycloak's login page, posts the credentials to the form found by its `kc-form-login` id, carrying cookies by hand, and reads the code from the redirect to an unused loopback port. That id comes from Keycloak's login theme, so check this script first when bumping the Keycloak image. Do not swap in the password grant or `client_credentials` to make it simpler: neither proves the path a real pre-registered client takes.

## Publishing

Releases are published by CI, not from a laptop. The flow:

1. Bump the version in `package.json`, `package-lock.json` and `VERSION` in
   `src/cli.ts` (`npm version X.Y.Z --no-git-tag-version` covers the first two),
   in a `chore: release X.Y.Z` PR.
2. After it merges, create a GitHub release tagged `vX.Y.Z` on `main`
   (`gh release create vX.Y.Z --target main --notes-file ...`).
3. `.github/workflows/publish.yml` runs on the published release, checks the tag
   matches `package.json`, builds, and runs `npm stage publish`.
4. **Approve the staged version.** Nothing is live until a maintainer approves it
   on npmjs.com (package → Staged Packages → Approve) or with
   `npm stage approve <stage-id>` (`npm stage list` shows the id). Approval needs
   2FA. A release isn't done until this step is.

**Authentication is npm trusted publishing (OIDC), not a token.** The package's
npm settings name this repo and `publish.yml` as its trusted publisher, and the
workflow's `id-token: write` permission lets npm verify the run. There is no
`NPM_TOKEN` to rotate — that secret expired once and silently broke a release.
Things that keep it working:

- **The trusted publisher is stage-only, deliberately.** "Allow npm publish" is
  left unchecked on npmjs.com, so CI can stage a version but never ship one on
  its own. This CLI runs on users' machines via `npx`, so a compromised release
  would execute immediately; the human approval is the guard. Switching the
  workflow back to plain `npm publish` fails with `403 OIDC permission denied
  for this action` — that is this setting working, not a bug.
- **npm must be ≥ 11.15.0** (staged publishing). The npm bundled with
  Node varies by release, so the
  workflow upgrades npm before publishing. Don't remove that step.
- **Renaming `publish.yml` breaks publishing** until the trusted publisher on
  npmjs.com is updated to the new filename.

If a release's publish run fails, fix the cause and re-run it manually with the
workflow's `workflow_dispatch` trigger (`gh workflow run publish.yml -f tag=vX.Y.Z`)
rather than deleting and recreating the release.

## CLI Modes

The CLI supports two modes:

### Interactive Mode (default)
When run without arguments, prompts the user for all options:
```bash
npx @agentailor/create-mcp-server
```

### CLI Mode
When any `--arg` is provided, all options must be specified via arguments (or use defaults):
```bash
npx @agentailor/create-mcp-server --name=my-server [options]
```

**CLI Options:**
| Option | Short | Default | Values |
|--------|-------|---------|--------|
| `--name` | `-n` | (required) | alphanumeric, hyphens, underscores |
| `--package-manager` | `-p` | `npm` | npm, pnpm, yarn |
| `--framework` | `-f` | `sdk` | sdk only — accepted for compatibility; `fastmcp` exits with a removal message |
| `--stdio` | — | `false` | flag; uses stdio transport instead of HTTP |
| `--template` | `-t` | — | **deprecated**; stateless, stateful accepted, prints a warning, no effect on output |
| `--oauth` | — | `false` | flag (HTTP only, incompatible with --stdio) |
| `--no-git` | — | `false` | flag |
| `--no-skills` | — | `false` | flag; skips writing the tool-design skill |

## Framework

### Official MCP SDK — v2

Uses the **MCP TypeScript SDK v2** split packages with Express.js for full control:

- `@modelcontextprotocol/server` — `McpServer`, `createMcpHandler`, types, OAuth types; `/stdio` subpath exports `serveStdio`
- `@modelcontextprotocol/express` — `createMcpExpressApp`, `requireBearerAuth`, `mcpAuthMetadataRouter`, `getOAuthProtectedResourceMetadataUrl`
- `@modelcontextprotocol/node` — `toNodeHandler` (depends on `hono` `^4`)

Generated projects serve protocol revision **`2026-07-28`** and also accept 2025-era clients.

Key v2 API notes:
- `registerTool`/`registerPrompt` take a **Standard Schema** (`inputSchema: z.object({...})`), not a raw shape. Requires zod ≥ 4.2.0 — zod 3.x fails silently on `tools/list`.
- Handler second argument is `ctx`, not `extra` (`ctx.mcpReq.signal`, `ctx.http?.authInfo`).
- Logging/sampling/roots are deprecated (SEP-2577); templates avoid `sendLoggingMessage`.
- Nothing in v2 puts `2026-07-28` on the wire by default — it is an explicit opt-in via `createMcpHandler` / `serveStdio`.

### FastMCP — removed in 0.10.0

FastMCP was deprecated in 0.9.0 and removed in 0.10.0. It never migrated to SDK v2 — it depends on the `@modelcontextprotocol/sdk` v1 monolith — so its projects stayed on the 2025-era protocol, and it never got the test suite SDK projects ship. Keeping it meant a second set of templates that lagged on every axis this CLI cares about.

What remains on purpose:

- **`--framework` is still parsed.** `--framework=sdk` keeps working for existing scripts. `--framework=fastmcp` exits with `FASTMCP_REMOVED_MESSAGE` (in `src/cli.ts`), which points at `npx @agentailor/create-mcp-server@0.9`, the last line that scaffolds FastMCP. The check runs before the `--name` check, so the user learns why first.
- **The 0.9.x line on npm is the escape hatch.** Do not deprecate it on npm; it is what the removal message tells people to use.

Do not re-add a second framework without a plan for keeping it at parity — tests, protocol revision, and the generated `AGENTS.md`.

## Templates

### SDK Templates

#### sdk/http

A streamable HTTP MCP server using SDK v2. `createMcpHandler` runs the server factory once per request, so a fresh `McpServer` serves every call.

This directory is also where the transport-independent primitives live (`server.ts`, `tools.ts`, `prompts.ts`, `resources.ts`, the store and the emitted tests); `sdk/stdio` re-exports them rather than keeping a copy.

Features:
- Express.js via `createMcpExpressApp` + `toNodeHandler`
- Single `app.all('/mcp', ...)` route — the handler owns method dispatch
- Serves protocol `2026-07-28`; 2025-era clients handled via the default `legacy: 'stateless'`
- The notes example: `list_notes` / `get_note` / `create_note` / `delete_note`, a `notes://{id}` resource template, and a `summarize-notes` prompt
- `delete_note` is the elicitation example — see [Elicitation](#elicitation-delete_note)
- Health check at `GET /health`
- Environment variable support for PORT and ALLOWED_HOSTS
- **Optional OAuth authentication** (`withOAuth`, `auth.ts`)

##### Why there is no stateful template any more

SDK v1 needed separate stateless and stateful HTTP templates. v2 does not: `createMcpHandler` runs the server factory **once per request**, and its default `legacy: 'stateless'` serves 2025-era clients through that same path, so there is no session state left for a "stateful" variant to hold. The two directories generated identical projects, and were collapsed into `sdk/http/` (issue #26).

Consequences to keep in mind when editing:

- `--template` is **deprecated**. It is still parsed (hidden from `--help`) so existing scripts keep working; passing it prints `TEMPLATE_DEPRECATED_MESSAGE` from `src/cli.ts` and has no effect on output. Remove it outright in a future breaking release — it is not wired to anything.
- OAuth is keyed off `withOAuth`, never off a template type. `project-generator.ts` once resolved `getAuthTemplate` through a template-type map; when both types converged that silently produced no `auth.ts`.
- If a session-based variant is ever needed again, build it on `NodeStreamableHTTPServerTransport` from `@modelcontextprotocol/node`.

##### OAuth Option

OAuth applies to any SDK HTTP project. When enabled:
- Generates `src/auth.ts` with JWKS/JWT-based OAuth middleware
- Uses any OIDC-compliant provider (Auth0, Keycloak, Azure AD, Okta, etc.)
- Environment variables: `OAUTH_ISSUER_URL`, `OAUTH_AUDIENCE` (optional)
- Token verification via JWKS (fetches public keys from `{issuer}/.well-known/jwks.json`)
- Protected resource metadata endpoint at `/.well-known/oauth-protected-resource`
- Server startup validation ensures OAuth provider is reachable
- `requireBearerAuth` attaches `AuthInfo` to `req.auth`; `toNodeHandler` forwards it to handlers as `ctx.http.authInfo`
- **The verifier must throw `OAuthError`, never a plain `Error`.** `requireBearerAuth` maps only `OAuthError` to a `401` + `WWW-Authenticate` challenge; anything else becomes a `500 server_error` with no challenge header, leaving clients no signal to re-authenticate. `auth.ts` therefore converts every `jose` failure (bad signature, expired, wrong issuer/audience) into `new OAuthError(OAuthErrorCode.InvalidToken, ...)`. Note `OAuthError`/`OAuthErrorCode` are **value** exports of `@modelcontextprotocol/server` — import them alongside, not inside, the existing `import type` line.
- The 401 body is a fixed `'Token verification failed'` rather than the `jose` message, so callers can't probe *why* a token was rejected; the specific reason still goes to the server log. The `!JWKS` guard stays a plain `Error` on purpose — that is a server misconfiguration and belongs in the 500 bucket.
- See [docs/oauth-setup.md](docs/oauth-setup.md) for provider-specific setup instructions

#### sdk/stdio

A stdio MCP server using SDK v2. Uses `serveStdio` — for local clients like Claude Desktop.

Features:
- `serveStdio(() => getServer())` from `@modelcontextprotocol/server/stdio` (no HTTP server, no Express)
- Pins one server instance per connection; negotiates protocol era from the opening exchange
- Same example tools, prompt, and resource as the shared HTTP template
- No PORT/ALLOWED_HOSTS environment variables
- No Dockerfile generated (stdio servers are run directly)
- MCP Inspector CLI mode (`mcp-inspector --cli node dist/index.js`)
- stdout is reserved for the MCP protocol — log to stderr only

Generated project structure for HTTP templates (+auth.ts when OAuth is enabled, +pnpm-workspace.yaml for pnpm):
```
{project-name}/
├── src/
│   ├── server.ts             # Creates the McpServer, registers the primitives
│   ├── tools.ts              # Tool definitions
│   ├── prompts.ts            # Prompt definitions
│   ├── resources.ts          # Resource definitions
│   ├── notes-store.ts        # Example data layer
│   ├── notes-store.test.ts   # Store unit tests
│   ├── server.test.ts        # Payload-level tests
│   ├── index.ts              # Server startup configuration
│   └── auth.ts               # OAuth middleware (HTTP + OAuth only)
├── Dockerfile        # Multi-stage Docker build
├── .dockerignore     # Docker ignore file
├── package.json
├── tsconfig.json
├── .gitignore
├── .env.example
├── AGENTS.md
└── README.md
```

Generated project structure for stdio templates (no Dockerfile, +pnpm-workspace.yaml for pnpm):
```
{project-name}/
├── src/
│   ├── server.ts             # Creates the McpServer, registers the primitives
│   ├── tools.ts              # Tool definitions
│   ├── prompts.ts            # Prompt definitions
│   ├── resources.ts          # Resource definitions
│   ├── notes-store.ts        # Example data layer
│   ├── notes-store.test.ts   # Store unit tests
│   ├── server.test.ts        # Payload-level tests
│   └── index.ts              # stdio transport startup
├── package.json
├── tsconfig.json
├── .gitignore
├── .env.example
├── AGENTS.md
└── README.md
```

## Deployment

All generated projects include deployment configuration by default:

### Dockerfile

Multi-stage build for production:
- Uses Node 24 Alpine as base image (Node 25 and later drop Corepack, which the pnpm and yarn variants use)
- Builds TypeScript in builder stage
- Copies only production dependencies and dist to final image
- Exposes port 3000

### Health Check Endpoint

All templates include a `GET /health` endpoint:
- Express route added in `index.ts`
