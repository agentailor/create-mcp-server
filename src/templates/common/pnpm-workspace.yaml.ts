/**
 * pnpm 11+ fails the install (ERR_PNPM_IGNORED_BUILDS) when a dependency has a
 * build script the project has not decided on, and reads that decision only from
 * pnpm-workspace.yaml. Emitted for pnpm projects only. `packages` is there for
 * pnpm 9, which refuses to install when the file exists without it.
 */
export function getPnpmWorkspaceTemplate(): string {
  return `packages:
  - '.'

# pnpm fails the install until each dependency build script is allowed (true)
# or denied (false). Run \`pnpm approve-builds\` when a new dependency has one.
allowBuilds:
  # Its postinstall only matters in Inspector's own repository; it does nothing
  # when installed as a dependency.
  '@modelcontextprotocol/inspector': false
`;
}
