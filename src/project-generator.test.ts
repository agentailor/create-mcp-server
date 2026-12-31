import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateProject } from './project-generator.js';
import type { PackageManager, TransportType } from './templates/common/types.js';

describe('generateProject: pnpm-workspace.yaml', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'create-mcp-server-'));
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  async function generate(packageManager: PackageManager, transport: TransportType) {
    await generateProject({
      projectName: 'app',
      packageManager,
      transport,
      withOAuth: false,
      withGitInit: false,
      withSkills: false,
    });
    return join(dir, 'app');
  }

  it.each(['http', 'stdio'] as const)('should be written for pnpm (%s)', async (transport) => {
    const project = await generate('pnpm', transport);
    const workspace = await readFile(join(project, 'pnpm-workspace.yaml'), 'utf8');
    expect(workspace).toContain("'@modelcontextprotocol/inspector': false");
  });

  it.each(['npm', 'yarn'] as const)('should not be written for %s', async (packageManager) => {
    const project = await generate(packageManager, 'http');
    expect(existsSync(join(project, 'package.json'))).toBe(true);
    expect(existsSync(join(project, 'pnpm-workspace.yaml'))).toBe(false);
  });
});
