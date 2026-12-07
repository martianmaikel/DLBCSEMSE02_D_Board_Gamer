type ErrorDiagnostics = {
  hint?: string | null;
  details?: unknown;
  status?: number;
  cause?: unknown;
};

export class ModelError extends Error {
  readonly hint: string | null;
  readonly details: unknown;
  readonly status: number | undefined;
  readonly cause: unknown;

  constructor(
    readonly code: string,
    message: string,
    diagnostics: ErrorDiagnostics = {},
  ) {
    super(message);
    this.name = 'ModelError';
    this.hint = diagnostics.hint ?? null;
    this.details = diagnostics.details ?? null;
    this.status = diagnostics.status;
    this.cause = diagnostics.cause;
  }
}

function normalizeError(cause: unknown, fallbackCode: string, status?: number): ModelError {
  if (cause instanceof ModelError) {
    return cause;
  }

  const source =
    cause !== null && typeof cause === 'object'
      ? (cause as Partial<Record<'code' | 'message' | 'hint' | 'details' | 'status', unknown>>)
      : {};

  return new ModelError(
    typeof source.code === 'string' && source.code !== '' ? source.code : fallbackCode,
    typeof source.message === 'string'
      ? source.message
      : typeof cause === 'string'
        ? cause
        : 'Model request failed',
    {
      hint: typeof source.hint === 'string' ? source.hint : null,
      details: source.details,
      status: typeof source.status === 'number' ? source.status : status,
      cause,
    },
  );
}

type Response = { data: unknown; error: unknown; status?: number };
type ResultShape = 'row' | 'optionalRow' | 'list' | 'boolean' | 'void';

export function modelRequest<T extends Response>(
  request: () => PromiseLike<T>,
  shape: 'optionalRow' | 'void',
  unexpectedMessage: string,
  fallbackCode?: string,
): Promise<T['data']>;
export function modelRequest<T extends Response>(
  request: () => PromiseLike<T>,
  shape: 'row' | 'list' | 'boolean',
  unexpectedMessage: string,
  fallbackCode?: string,
): Promise<NonNullable<T['data']>>;
export async function modelRequest<T extends Response>(
  request: () => PromiseLike<T>,
  shape: ResultShape,
  unexpectedMessage: string,
  fallbackCode = 'request_failed',
): Promise<T['data']> {
  let response;
  try {
    response = await request();
  } catch (cause) {
    throw normalizeError(cause, fallbackCode);
  }

  if (response?.error != null) {
    throw normalizeError(response.error, fallbackCode, response.status);
  }

  if (!response || response.error !== null || !matchesShape(response.data, shape)) {
    throw new ModelError('unexpected_response', unexpectedMessage, { status: response?.status });
  }

  return response.data;
}

function matchesShape(data: unknown, shape: ResultShape): boolean {
  switch (shape) {
    case 'row':
      return data !== null && typeof data === 'object' && !Array.isArray(data);
    case 'optionalRow':
      return data === null || matchesShape(data, 'row');
    case 'list':
      return Array.isArray(data);
    case 'boolean':
      return typeof data === 'boolean';
    case 'void':
      return data === null;
  }
}
