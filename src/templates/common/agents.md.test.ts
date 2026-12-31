import { describe, it, expect } from 'vitest';
import { getAgentsMdTemplate } from './agents.md.js';

describe('getAgentsMdTemplate', () => {
  const projectName = 'test-project';
  const sdkHttp = { transport: 'http' } as const;
  const sdkStdio = { transport: 'stdio' } as const;

  it('should title the document with the project name', () => {
    expect(getAgentsMdTemplate(projectName, sdkHttp)).toContain(`# ${projectName}`);
  });

  // The shipped example is meant to be deleted once real tools exist, but
  // AGENTS.md stays. Anything naming the example rots the moment it goes.
  it('should not reference the shipped example', () => {
    for (const options of [sdkHttp, sdkStdio]) {
      const template = getAgentsMdTemplate(projectName, options);
      expect(template).not.toContain('notes-store');
      expect(template).not.toContain('list_notes');
      expect(template).not.toContain('get_note');
      expect(template).not.toContain('create_note');
      expect(template).not.toContain('delete_note');
      expect(template).not.toContain('summarize-notes');
    }
  });

  it('should say the example is meant to be replaced', () => {
    for (const options of [sdkHttp, sdkStdio]) {
      expect(getAgentsMdTemplate(projectName, options)).toContain('meant to be replaced');
    }
  });

  // The README covers running the project; this file covers changing it.
  it('should point at the README rather than restate it', () => {
    const template = getAgentsMdTemplate(projectName, sdkHttp);
    expect(template).toContain('[README](README.md)');
    expect(template).not.toContain('docker build');
    expect(template).not.toContain('OAUTH_ISSUER_URL');
  });

  describe('tool guidance', () => {
    it('should carry the naming rule and its reason', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain('Name it for the action, with its noun');
      // The generated name is interpolated so the warning is concrete.
      expect(template).toContain(`${projectName}_invoices_list`);
    });

    it('should cover the contracts a description makes', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain('say so and say how to continue');
      expect(template).toContain('isError');
      expect(template).toContain('Document every parameter');
      expect(template).toContain('Make anything that acts safe to repeat');
    });

    it('should cover elicitation for every transport', () => {
      for (const options of [sdkHttp, sdkStdio]) {
        const template = getAgentsMdTemplate(projectName, options);
        expect(template).toContain('## Asking the user before acting');
        expect(template).toContain('inputRequired');
        expect(template).toContain('Check the capability first');
        // The spec forbids eliciting credentials; the rule must survive edits.
        expect(template).toContain('collect passwords, API keys, tokens or other secrets');
      }
    });

    // Only HTTP serves 2025-era clients without a connection to carry the
    // question, so only HTTP should warn about it.
    it('should explain the HTTP-only 2025 limitation only for HTTP', () => {
      const marker = 'no connection left to carry the question';
      expect(getAgentsMdTemplate(projectName, sdkHttp)).toContain(marker);
      expect(getAgentsMdTemplate(projectName, sdkStdio)).not.toContain(marker);
    });

    it('should say how to organize tools as they grow', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain('Organizing tools as they grow');
      expect(template).toContain('src/tools/');
      expect(template).toContain('composition root');
    });
  });

  describe('per-transport guidance', () => {
    it('should warn HTTP projects about per-request server state', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain('once per request');
      expect(template).toContain('module scope');
    });

    it('should give stdio projects the stdout rule instead', () => {
      const template = getAgentsMdTemplate(projectName, sdkStdio);
      expect(template).toContain('stdout belongs to the protocol');
      expect(template).toContain('console.error');
      expect(template).not.toContain('once per request');
    });
  });

  describe('OAuth', () => {
    it('should explain the OAuthError requirement when OAuth is enabled', () => {
      const template = getAgentsMdTemplate(projectName, { ...sdkHttp, withOAuth: true });
      expect(template).toContain('OAuthError');
      expect(template).toContain('WWW-Authenticate');
      expect(template).toContain('src/auth.ts');
    });

    it('should omit the OAuth section when OAuth is disabled', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).not.toContain('OAuthError');
      expect(template).not.toContain('src/auth.ts');
    });
  });

  describe('testing guidance', () => {
    it('should frame the suite as an example rather than a quota', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain('not a quota to match');
      expect(template).toContain('src/server.test.ts');
    });
  });

  describe('layout', () => {
    it('should describe the split primitives for SDK projects', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain('src/tools.ts');
      expect(template).toContain('MCP imports');
      expect(template).toContain('Keep that seam');
    });
  });

  describe('commands', () => {
    it('should use the selected package manager', () => {
      const template = getAgentsMdTemplate(projectName, { ...sdkHttp, packageManager: 'yarn' });
      expect(template).toContain('yarn dev');
      expect(template).toContain('yarn build');
      expect(template).not.toContain('npm run');
    });
  });

  describe('tool-design skill', () => {
    it('should point at the installed skill and how to update it', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain('.agents/skills/tool-design/SKILL.md');
      expect(template).toContain('npx skills update -p -y');
    });

    it('should say how to add the skill when it is absent', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain(
        'npx skills add agentailor/skills --skill tool-design -a universal'
      );
    });

    // The skill is meant to be shared, so .agents/ belongs in version control.
    it('should say to commit the skill directory', () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain('Commit `.agents/`');
    });

    // With --no-skills there is no .agents/ to point at; send the reader upstream.
    it('should link upstream and give the install command when the skill is absent', () => {
      for (const options of [sdkHttp, sdkStdio]) {
        const template = getAgentsMdTemplate(projectName, { ...options, withSkills: false });
        expect(template).not.toContain('.agents/');
        expect(template).not.toContain('npx skills update');
        expect(template).toContain('https://github.com/agentailor/skills/tree/main/tool-design');
        expect(template).toContain('npx skills add agentailor/skills --skill tool-design');
      }
    });

    // The copy is vendored, so updating is the user's choice, not automatic.
    it("should frame the update as the reader's choice", () => {
      const template = getAgentsMdTemplate(projectName, sdkHttp);
      expect(template).toContain('yours to run');
      expect(template).toContain('shipped with the CLI you used');
    });
  });
});
