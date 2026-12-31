export function getStoreTestTemplate(): string {
  return `import { describe, it, expect, beforeEach } from 'vitest';
import * as notes from './notes-store.js';

// The store has no MCP imports, so these run without a server or a transport.
// Keep this file short: a test belongs here only when a tool contract depends on
// it - the rest of the store is ordinary code that needs no demonstration.

describe('notes-store', () => {
  beforeEach(() => {
    notes.seedForTests([]);
  });

  it('reports the full match count, not the size of the page', () => {
    // list_notes can only say "showing 5 of 30" because the store reports both.
    // A store that returned rows.length as the total would make every truncated
    // result look complete - the tool would lie without anything failing.
    for (let i = 0; i < 30; i++) {
      notes.create({ title: 'note ' + i, body: '' });
    }

    const result = notes.list({ limit: 5 });

    expect(result.rows).toHaveLength(5);
    expect(result.total).toBe(30);
  });
});
`;
}
