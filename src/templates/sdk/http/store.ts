export function getStoreTemplate(): string {
  return `// Domain logic, deliberately free of MCP imports.
//
// This module is imported once, so the notes live for the lifetime of the
// process. That matters: the MCP server factory runs once per request, so
// anything stored on the server instance would be discarded between calls and
// notes_create would never be visible to a later notes_list.
//
// Replace this with your own data layer. Keep the seam: tools stay thin, the
// logic stays testable without a transport.

export interface Note {
  id: string;
  title: string;
  body: string;
  tags: string[];
  createdAt: string;
}

export interface ListResult {
  /** The page of notes, capped by \`limit\`. */
  rows: Note[];
  /** How many notes matched the filter in total, before the cap was applied. */
  total: number;
}

export class UnknownTagError extends Error {
  constructor(readonly tag: string) {
    super(\`Unknown tag: \${tag}\`);
    this.name = 'UnknownTagError';
  }
}

export const MAX_TITLE_LENGTH = 120;

/** How long an identical note counts as a likely repeat rather than a new one. */
export const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;

const notes = new Map<string, Note>();

// Ids of deleted notes, so deleting twice can be told apart from a wrong id.
// With a database this would be a deleted_at column.
const deletedIds = new Set<string>();

let counter = 0;

function nextId(): string {
  counter += 1;
  return \`note_\${counter.toString(16).padStart(8, '0')}\`;
}

/** Every tag currently in use, so callers can tell a typo from an empty result. */
export function knownTags(): string[] {
  const tags = new Set<string>();
  for (const note of notes.values()) {
    for (const tag of note.tags) tags.add(tag);
  }
  return [...tags].sort();
}

/**
 * Returns a page of notes plus the unfiltered match count.
 *
 * \`total\` is the number of matches, not the number returned - the caller needs
 * both to tell the agent honestly that a result was truncated.
 */
export function list(options: { tag?: string; limit: number }): ListResult {
  const { tag, limit } = options;

  if (tag !== undefined && !knownTags().includes(tag)) {
    throw new UnknownTagError(tag);
  }

  const matches = [...notes.values()]
    .filter((note) => tag === undefined || note.tags.includes(tag))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { rows: matches.slice(0, limit), total: matches.length };
}

export function get(id: string): Note | undefined {
  return notes.get(id);
}

/**
 * The newest note with the same content saved within the last few minutes.
 *
 * Tags are compared in any order. Older matches are ignored: the same note a
 * day later is more likely to be meant.
 */
export function findRecentDuplicate(input: { title: string; body: string; tags?: string[] }): Note | undefined {
  const title = input.title.trim();
  const tags = tagKey(input.tags ?? []);
  const since = Date.now() - DUPLICATE_WINDOW_MS;

  return [...notes.values()]
    .reverse()
    .find(
      (note) =>
        note.title === title &&
        note.body === input.body &&
        tagKey(note.tags) === tags &&
        Date.parse(note.createdAt) >= since
    );
}

function tagKey(tags: string[]): string {
  return JSON.stringify([...tags].sort());
}

export function create(input: { title: string; body: string; tags?: string[] }): Note {
  const title = input.title.trim();

  if (title.length === 0) {
    throw new RangeError('title must not be empty');
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new RangeError(\`title must be \${MAX_TITLE_LENGTH} characters or fewer\`);
  }

  const note: Note = {
    id: nextId(),
    title,
    body: input.body,
    tags: input.tags ?? [],
    createdAt: new Date().toISOString(),
  };

  notes.set(note.id, note);
  return note;
}

/** Deletes a note. Returns false when no note had that id. */
export function remove(id: string): boolean {
  const removed = notes.delete(id);
  if (removed) deletedIds.add(id);
  return removed;
}

/** True when a note had this id and has been deleted. */
export function wasDeleted(id: string): boolean {
  return deletedIds.has(id);
}

/** Test helper: replaces all notes. Not part of the tool surface. */
export function seedForTests(seed: Note[]): void {
  notes.clear();
  deletedIds.clear();
  counter = 0;
  for (const note of seed) notes.set(note.id, note);
}
`;
}
