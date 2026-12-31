#!/usr/bin/env node
/**
 * Fetches the latest versions of all template dependencies from npm and
 * updates the hardcoded version strings in src/templates/common/package.json.ts.
 *
 * Usage via npm scripts:
 *   npm run update-template-deps      # update in place
 *   npm run update-template-deps:dry  # print changes only, no 
 * Usage via direct node command:
 *   node scripts/update-template-deps.mjs           # update in place
 *   node scripts/update-template-deps.mjs --dry-run # print changes only 
 */

import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_FILE = resolve(__dirname, '../src/templates/common/package.json.ts');
const DRY_RUN = process.argv.includes('--dry-run');

// Excludes '@modelcontextprotocol/sdk' (v1) by design - see "Template
// dependencies" in AGENTS.md before adding packages here.
const TEMPLATE_PACKAGES = [
  '@modelcontextprotocol/server',
  '@modelcontextprotocol/express',
  '@modelcontextprotocol/node',
  '@modelcontextprotocol/inspector',
  // devDependency of generated SDK projects, for the in-memory test harness.
  // Must track @modelcontextprotocol/server's major; the script cannot enforce
  // that, so check it when a major is flagged.
  '@modelcontextprotocol/client',
  'express',
  'hono',
  'zod',
  'dotenv',
  'jose',
  'typescript',
  'vitest',
  '@types/node',
  '@types/express',
];

// Packages that must not follow `latest`. Each stays inside its range until the
// reason no longer applies; the run prints what is being held back.
const HELD_PACKAGES = {
  // 2.14+ requires Node ^22.23.4 || ^24.22.1 || >=26.12.1, above the
  // engines floor of generated projects.
  '@modelcontextprotocol/inspector': '~2.13.0',
  // @modelcontextprotocol/node depends on hono ^4.
  hono: '^4.0.0',
};

// A major bump needs a human to build a real generated project before it ships.
function isMajorBump(oldVersion, newVersion) {
  if (oldVersion === '?') return false;
  return oldVersion.split('.')[0] !== newVersion.split('.')[0];
}

function getLatestVersion(pkg, range) {
  try {
    if (!range) return execSync(`npm view ${pkg} version`, { encoding: 'utf8' }).trim();

    // A range returns one version or a list of them.
    const found = JSON.parse(
      execSync(`npm view "${pkg}@${range}" version --json`, { encoding: 'utf8' })
    );
    return [found]
      .flat()
      .filter((version) => !version.includes('-'))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .at(-1);
  } catch (err) {
    console.error(`  Failed to fetch version for ${pkg}: ${err.message}`);
    return null;
  }
}

// Escapes special regex characters in a package name (e.g. @, /)
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\@/]/g, '\\$&');
}

function updateVersionInContent(content, pkg, newVersion) {
  // Pattern 1: quoted key — '@scope/pkg': '^1.0.0' or "@scope/pkg": "^1.0.0"
  const quotedKey = new RegExp(
    `(['"]${escapeRegex(pkg)}['"]\\s*:\\s*['"][~^])[\\d.]+(['"])`,
    'g'
  );
  // Pattern 2: unquoted key — pkg: '^1.0.0'
  const unquotedKey = new RegExp(
    `(\\b${escapeRegex(pkg)}\\s*:\\s*['"][~^])[\\d.]+(['"])`,
    'g'
  );
  // Pattern 3: bracket assignment — dependencies['pkg'] = '^1.0.0'
  const bracketAssign = new RegExp(
    `(\\[['"]${escapeRegex(pkg)}['"]\\]\\s*=\\s*['"][~^])[\\d.]+(['"])`,
    'g'
  );
  return content
    .replace(quotedKey, `$1${newVersion}$2`)
    .replace(unquotedKey, `$1${newVersion}$2`)
    .replace(bracketAssign, `$1${newVersion}$2`);
}

async function main() {
  console.log(`Fetching latest versions for ${TEMPLATE_PACKAGES.length} packages...\n`);

  let content = readFileSync(TEMPLATE_FILE, 'utf8');
  let hasChanges = false;
  const majorBumps = [];

  for (const pkg of TEMPLATE_PACKAGES) {
    const range = HELD_PACKAGES[pkg];
    const newVersion = getLatestVersion(pkg, range);
    if (!newVersion) continue;

    const latest = range ? getLatestVersion(pkg) : newVersion;
    const held = latest && latest !== newVersion ? `   [HELD at ${range}, latest is ${latest}]` : '';

    // Extract current file version BEFORE comparison or mutation.
    // Tries quoted key, unquoted key, and bracket assignment forms.
    const oldMatch =
      content.match(new RegExp(`['"]${escapeRegex(pkg)}['"]\\s*:\\s*['"][~^]([\\d.]+)['"]`)) ||
      content.match(new RegExp(`\\b${escapeRegex(pkg)}\\s*:\\s*['"][~^]([\\d.]+)['"]`)) ||
      content.match(new RegExp(`\\[['"]${escapeRegex(pkg)}['"]\\]\\s*=\\s*['"][~^]([\\d.]+)['"]`));
    const oldVersion = oldMatch ? oldMatch[1] : '?';

    const updated = updateVersionInContent(content, pkg, newVersion);

    if (updated === content) {
      console.log(`  ${pkg}: ${oldVersion} (up to date)${held}`);
    } else {
      const major = isMajorBump(oldVersion, newVersion);
      console.log(`  ${pkg}: ${oldVersion} → ${newVersion}${major ? '   [MAJOR]' : ''}${held}`);
      if (major) majorBumps.push(`${pkg}: ${oldVersion} → ${newVersion}`);
      content = updated;
      hasChanges = true;
    }
  }

  console.log();

  if (majorBumps.length > 0) {
    console.log(`Major version bumps (${majorBumps.length}):`);
    for (const bump of majorBumps) {
      console.log(`  ${bump}`);
    }
    console.log(
      '\n  Generate a project for each variant and run install + build before merging.\n'
    );
  }

  if (!hasChanges) {
    console.log('All packages are already at their latest versions. Nothing to update.');
    return;
  }

  if (DRY_RUN) {
    console.log('Dry run — no files were written.');
  } else {
    writeFileSync(TEMPLATE_FILE, content, 'utf8');
    console.log(`Updated: src/templates/common/package.json.ts`);
  }
}

main();
