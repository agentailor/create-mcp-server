// Domain logic, deliberately free of MCP imports.
//
// This module is imported once, so the notes live for the lifetime of the
// process. That matters: the MCP server factory runs once per request, so
// anything stored on the server instance would be discarded between calls and
// notes_create would never be visible to a later notes_list.
//
// Replace this with your own data layer. Keep the seam: tools stay thin, the
// logic stays testable without a transport.
//
// example: every function takes an `owner` (the signed-in user's id), and each
// owner only ever sees their own notes. The store does not know about OAuth;
// it just partitions by a string the tools hand it.

export interface Note {
  id: string;
  title: string;
  body: string;
  tags: string[];
  createdAt: string;
}

export interface ListResult {
  /** The page of notes, capped by `limit`. */
  rows: Note[];
  /** How many notes matched the filter in total, before the cap was applied. */
  total: number;
}

export class UnknownTagError extends Error {
  constructor(readonly tag: string) {
    super(`Unknown tag: ${tag}`);
    this.name = 'UnknownTagError';
  }
}

export const MAX_TITLE_LENGTH = 120;

/** How long an identical note counts as a likely repeat rather than a new one. */
export const DUPLICATE_WINDOW_MS = 5 * 60 * 1000;

const notesByOwner = new Map<string, Map<string, Note>>();

function notesOf(owner: string): Map<string, Note> {
  let notes = notesByOwner.get(owner);
  if (!notes) {
    notes = new Map();
    notesByOwner.set(owner, notes);
  }
  return notes;
}

// example: deleted ids are kept per owner too. Asking about someone else's
// deleted note must read as "no such note", not "already deleted".
const deletedIdsByOwner = new Map<string, Set<string>>();

function deletedIdsOf(owner: string): Set<string> {
  let ids = deletedIdsByOwner.get(owner);
  if (!ids) {
    ids = new Set();
    deletedIdsByOwner.set(owner, ids);
  }
  return ids;
}

let counter = 0;

function nextId(): string {
  counter += 1;
  return `note_${counter.toString(16).padStart(8, '0')}`;
}

/** Every tag currently in use, so callers can tell a typo from an empty result. */
export function knownTags(owner: string): string[] {
  const tags = new Set<string>();
  for (const note of notesOf(owner).values()) {
    for (const tag of note.tags) tags.add(tag);
  }
  return [...tags].sort();
}

/**
 * Returns a page of notes plus the unfiltered match count.
 *
 * `total` is the number of matches, not the number returned - the caller needs
 * both to tell the agent honestly that a result was truncated.
 */
export function list(owner: string, options: { tag?: string; limit: number }): ListResult {
  const { tag, limit } = options;

  if (tag !== undefined && !knownTags(owner).includes(tag)) {
    throw new UnknownTagError(tag);
  }

  const matches = [...notesOf(owner).values()]
    .filter((note) => tag === undefined || note.tags.includes(tag))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { rows: matches.slice(0, limit), total: matches.length };
}

export function get(owner: string, id: string): Note | undefined {
  return notesOf(owner).get(id);
}

// example: added, for create_note. Same as the template, scoped to the owner.
/**
 * The newest note with the same content saved within the last few minutes.
 *
 * Tags are compared in any order. Older matches are ignored: the same note a
 * day later is more likely to be meant.
 */
export function findRecentDuplicate(
  owner: string,
  input: { title: string; body: string; tags?: string[] }
): Note | undefined {
  const title = input.title.trim();
  const tags = tagKey(input.tags ?? []);
  const since = Date.now() - DUPLICATE_WINDOW_MS;

  return [...notesOf(owner).values()]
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

export function create(
  owner: string,
  input: { title: string; body: string; tags?: string[] }
): Note {
  const title = input.title.trim();

  if (title.length === 0) {
    throw new RangeError('title must not be empty');
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new RangeError(`title must be ${MAX_TITLE_LENGTH} characters or fewer`);
  }

  const note: Note = {
    id: nextId(),
    title,
    body: input.body,
    tags: input.tags ?? [],
    createdAt: new Date().toISOString(),
  };

  notesOf(owner).set(note.id, note);
  return note;
}

// example: added, for delete_note. Only the owner's own notes can be removed.
/** Deletes one of the owner's notes. Returns false when they had no note with that id. */
export function remove(owner: string, id: string): boolean {
  const removed = notesOf(owner).delete(id);
  if (removed) deletedIdsOf(owner).add(id);
  return removed;
}

// example: added, for a repeated delete_note.
/** True when the owner had a note with this id and it has been deleted. */
export function wasDeleted(owner: string, id: string): boolean {
  return deletedIdsOf(owner).has(id);
}

/** Test helper: clears every owner's notes, then seeds one owner. */
export function seedForTests(seed: Note[], owner = 'local'): void {
  notesByOwner.clear();
  deletedIdsByOwner.clear();
  counter = 0;
  for (const note of seed) notesOf(owner).set(note.id, note);
}
