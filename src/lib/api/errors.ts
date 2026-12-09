export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
    public headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const notFound = (what: string) => new ApiError(404, 'not_found', `${what} not found.`);
export const badRequest = (message: string, details?: unknown) => new ApiError(400, 'invalid_request', message, details);
export const conflict = (message: string, details?: unknown) => new ApiError(409, 'conflict', message, details);

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof ApiError) {
    return json(
      { error: { code: error.code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}) } },
      error.status,
      error.headers,
    );
  }
  console.error('[api/v1]', error);
  return json({ error: { code: 'internal_error', message: 'Something went wrong.' } }, 500);
}
