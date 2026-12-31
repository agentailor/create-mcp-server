export function getToolsTemplate(): string {
  return `import {
  acceptedContent,
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  inputResponse,
} from '@modelcontextprotocol/server';
import type {
  CallToolResult,
  ClientCapabilities,
  InputRequiredResult,
  McpServer,
  ServerContext,
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import * as notes from './notes-store.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

// Names are action-oriented and carry their noun ("list_notes", not "list").
// Most MCP clients prepend the server name, so an extra "notes_" prefix here
// would surface as "my-server_notes_list". A bare verb would collide with every
// other server's "list" on the clients that do not prefix.

export function registerTools(server: McpServer): void {
  server.registerTool(
    'list_notes',
    {
      description:
        'List saved notes, newest first, optionally filtered by tag. Use this to ' +
        'find a note before reading or referencing it - for example "what notes do ' +
        'I have?" or "show me my notes tagged release". Returns a page of notes ' +
        'plus the total number that matched, so a truncated result is explicit.',
      inputSchema: z.object({
        tag: z
          .string()
          .optional()
          .describe(
            'Only return notes carrying this tag. Exact match, case-sensitive. ' +
              'Example: "release". Omit to list every note.'
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_LIMIT)
          .optional()
          .describe(
            \`Maximum notes to return. Integer between 1 and \${MAX_LIMIT}. \` +
              \`Defaults to \${DEFAULT_LIMIT}.\`
          ),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ tag, limit }): Promise<CallToolResult> => {
      const effectiveLimit = limit ?? DEFAULT_LIMIT;

      let result;
      try {
        result = notes.list({ tag, limit: effectiveLimit });
      } catch (error) {
        if (error instanceof notes.UnknownTagError) {
          // An unknown tag and a tag with no notes both produce an empty list.
          // Saying which one happened stops the agent reporting "you have no
          // notes" when the truth is "that tag does not exist".
          const available = notes.knownTags();
          return toolError(
            \`No tag "\${error.tag}" exists, so no notes could match. \` +
              (available.length > 0
                ? \`Available tags: \${available.join(', ')}.\`
                : 'No notes carry tags yet.') +
              ' Call list_notes with no tag to see every note.'
          );
        }
        throw error;
      }

      const truncated = result.total > result.rows.length;

      return toolJson({
        notes: result.rows,
        returned: result.rows.length,
        matched: result.total,
        truncated,
        ...(truncated
          ? {
              hint:
                \`Showing \${result.rows.length} of \${result.total} matches. \` +
                'Narrow the result with a tag filter, or raise limit ' +
                \`(maximum \${MAX_LIMIT}).\`,
            }
          : {}),
      });
    }
  );

  server.registerTool(
    'get_note',
    {
      description:
        'Read one note in full by its id. Use this after list_notes has given ' +
        'you an id. Returns the note including its body and tags.',
      inputSchema: z.object({
        id: z
          .string()
          .describe(
            'Note id, exactly as returned by list_notes or create_note. ' +
              'Format: "note_" followed by 8 hex characters. Example: "note_0000000a".'
          ),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }): Promise<CallToolResult> => {
      const note = notes.get(id);

      if (!note) {
        return toolError(
          \`No note has id "\${id}". Ids look like "note_0000000a". \` +
            'Call list_notes to see the available notes and their ids.'
        );
      }

      return toolJson(note);
    }
  );

  server.registerTool(
    'create_note',
    {
      description:
        'Save a new note and return it, including the id assigned to it. Use ' +
        'the returned id to read the note back with get_note - no lookup needed. ' +
        'Returns status "created", or "possible_duplicate" when an identical note ' +
        'was saved in the last few minutes: nothing new is saved, and the ' +
        'earlier note is returned instead.',
      inputSchema: z.object({
        title: z
          .string()
          .describe(
            'Short title. Must be non-empty and at most ' +
              \`\${notes.MAX_TITLE_LENGTH} characters. Example: "Ship v2 checklist".\`
          ),
        body: z.string().describe('Note contents as plain text. May be empty.'),
        tags: z
          .array(z.string())
          .optional()
          .describe(
            'Tags used to filter in list_notes. Lowercase, no spaces. ' +
              'Example: ["release", "checklist"]. Defaults to no tags.'
          ),
        confirm_repeat: z
          .boolean()
          .optional()
          .describe(
            'Save the note even if an identical one was just saved. Defaults to ' +
              'false. Set true only after a "possible_duplicate" reply, when a ' +
              'second copy is really wanted.'
          ),
      }),
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ title, body, tags, confirm_repeat }): Promise<CallToolResult> => {
      // An agent that missed the first reply calls again, and MCP gives the
      // server no call id to recognise the repeat by. So point the likely
      // duplicate out and let the agent decide, rather than saving it twice or
      // blocking a copy the user wants.
      const earlier = confirm_repeat
        ? undefined
        : notes.findRecentDuplicate({ title, body, tags });

      if (earlier) {
        return toolJson({
          status: 'possible_duplicate',
          earlier,
          next:
            'Nothing new was saved, because this matches a note saved moments ago. ' +
            'Use the earlier note, or call create_note again with ' +
            'confirm_repeat: true if a second copy is really wanted.',
        });
      }

      try {
        return toolJson({ status: 'created', ...notes.create({ title, body, tags }) });
      } catch (error) {
        if (error instanceof RangeError) {
          return toolError(
            \`Could not save the note: \${error.message}. \` +
              'Retry with a corrected title, for example "Ship v2 checklist".'
          );
        }
        throw error;
      }
    }
  );

  server.registerTool(
    'delete_note',
    {
      description:
        'Permanently delete a note by its id. The user is asked to confirm ' +
        'first, and nothing is deleted without their yes. Returns deleted: true ' +
        'when the note is gone, or deleted: false with the reason - the user ' +
        'kept it, dismissed the question, or this client cannot ask them. Repeating ' +
        'the call for a note that is already deleted is harmless: it returns ' +
        'deleted: true without asking again.',
      inputSchema: z.object({
        id: z
          .string()
          .describe(
            'Id of the note to delete, exactly as returned by list_notes or ' +
              'create_note. Example: "note_0000000a".'
          ),
      }),
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ id }, ctx): Promise<CallToolResult | InputRequiredResult> => {
      const note = notes.get(id);
      if (!note) {
        // A repeat of a delete that worked is a success, not an error: "nothing
        // was deleted" would have the agent report that the delete failed.
        if (notes.wasDeleted(id)) return alreadyDeleted(id);

        return toolError(
          \`No note has id "\${id}", so nothing was deleted. \` +
            'Call list_notes to see the available notes and their ids.'
        );
      }

      // Elicitation runs in two rounds. The first call has no answer yet, so
      // the tool returns the question instead of a result. The client shows it
      // to the user and calls the tool again with their answer attached.
      const answer = inputResponse(ctx.mcpReq.inputResponses, CONFIRM_KEY);

      if (answer.kind !== 'elicit') {
        // Asking a client that cannot answer fails the whole call, so check
        // first and say plainly why nothing happened.
        if (!canAskUser(server, ctx)) {
          return toolJson({
            deleted: false,
            id,
            reason:
              'The user could not be asked to confirm (this client or connection ' +
              'does not support elicitation), so the note was not deleted. Ask ' +
              'the user to delete it themselves.',
          });
        }

        return inputRequired({
          inputRequests: {
            [CONFIRM_KEY]: inputRequired.elicit({
              message: \`Delete the note "\${note.title}"? This cannot be undone.\`,
              requestedSchema: CONFIRM_FORM,
            }),
          },
        });
      }

      // The answer comes from the client, so validate it rather than trust it.
      const decision = acceptedContent(ctx.mcpReq.inputResponses, CONFIRM_KEY, ConfirmAnswer);

      if (decision?.decision !== 'delete') {
        const reason =
          answer.action === 'accept' && decision === undefined
            ? 'The answer did not match the form, so the note was kept.'
            : NOT_DELETED[answer.action];
        return toolJson({ deleted: false, id, reason });
      }

      if (!notes.remove(id)) return alreadyDeleted(id);
      return toolJson({ deleted: true, id });
    }
  );
}

const CONFIRM_KEY = 'confirm';

// The form the user sees: one required choice. oneOf with const + title is the
// spec's labelled single-select, so clients can show "Delete it" rather than
// the raw value. Keep elicitation forms this small - they interrupt the user.
const CONFIRM_FORM = {
  type: 'object' as const,
  properties: {
    decision: {
      type: 'string' as const,
      title: 'Delete this note?',
      oneOf: [
        { const: 'delete', title: 'Delete it' },
        { const: 'keep', title: 'Keep it' },
      ],
    },
  },
  required: ['decision'],
};

const ConfirmAnswer = z.object({ decision: z.enum(['delete', 'keep']) });

// Each way of not saying yes gets its own reason, so the agent can report what
// actually happened instead of a bare "not deleted".
const NOT_DELETED = {
  accept: 'The user chose to keep the note.',
  decline: 'The user declined to delete the note.',
  cancel: 'The user dismissed the question without answering, so the note was kept.',
} as const;

/**
 * True when the client can show the user a form on this request.
 *
 * 2026-07-28 clients send their capabilities with every request; 2025-era
 * clients declared them once, when they connected. Over HTTP a 2025-era client
 * reads as unable to ask: each request gets a fresh server, so there is no
 * connection to carry the question back.
 */
function canAskUser(server: McpServer, ctx: ServerContext): boolean {
  const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
  const capabilities =
    (envelope?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined) ??
    server.server.getClientCapabilities();
  const elicitation = capabilities?.elicitation;
  // An empty elicitation capability means form mode, from before modes existed.
  return elicitation !== undefined && (elicitation.form !== undefined || elicitation.url === undefined);
}

/** The answer to a repeated delete: same outcome as the first, and says so. */
function alreadyDeleted(id: string): CallToolResult {
  return toolJson({
    deleted: true,
    id,
    note: 'This note was already deleted by an earlier call. Nothing more to do.',
  });
}

/** Wraps a payload as the JSON text result an agent reads. */
function toolJson(payload: unknown): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
  };
}

/**
 * An error the agent is meant to act on: it says what went wrong and what to
 * try next. isError keeps it a normal result rather than a protocol failure,
 * so the agent can recover instead of giving up.
 */
function toolError(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  };
}
`;
}
