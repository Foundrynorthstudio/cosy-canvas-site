import { apiRoute, methodNotAllowed } from '../../../lib/api/handler';
import { addNoteBody } from '../../../lib/api/schemas';
import { addNote } from '../../../lib/api/writes';

export const POST = apiRoute({
  scope: 'write',
  body: addNoteBody,
  handle: async ({ principal, body }) => ({ status: 201, body: await addNote(principal, body) }),
});

export const ALL = methodNotAllowed;
