import type { ModelError } from '@model';

import type { ActionResult, ControllerError, ControllerErrorCode } from './types';

/** Thrown inside the controller for an expected failure, turned into ActionResult by runAction. */
export class ControllerFailure extends Error {
  constructor(readonly error: ControllerError) {
    super(error.field ? `${error.code} (${error.field})` : error.code);
    this.name = 'ControllerFailure';
  }
}

export function fail(code: ControllerErrorCode, field?: string): never {
  throw new ControllerFailure(field === undefined ? { code } : { code, field });
}

/** What a model error means in the calling context. */
export interface ErrorContext {
  /** Meaning of a missing permission (42501), e.g. 'not-group-admin' for admin-only actions. */
  forbidden?: ControllerErrorCode;
}

type ModelErrorLike = Pick<ModelError, 'code' | 'hint' | 'status' | 'cause' | 'message'>;

// Duck typing instead of instanceof: keeps this module free of the model runtime (Supabase client).
function isModelErrorLike(value: unknown): value is ModelErrorLike {
  return value instanceof Error && typeof (value as { code?: unknown }).code === 'string';
}

const invalid = (field?: string): ControllerError =>
  field === undefined ? { code: 'invalid-input' } : { code: 'invalid-input', field };

// Stable hints of 22023 errors, see docs/model-api.md.
const INVALID_INPUT_HINTS = new Map<string, ControllerError>(
  Object.entries({
    group_name_empty: invalid('name'),
    username_empty: invalid('username'),
    session_start_required: invalid('startsAt'),
    session_duration_invalid: invalid('durationMinutes'),
    location_selection_invalid: invalid('locationId'),
    location_foreign: invalid('locationId'),
    location_address_empty: invalid('locationId'),
    membership_foreign: invalid('userId'),
    actual_host_invalid: invalid('userId'),
    successor_required: invalid('successorUserId'),
    successor_invalid: invalid('successorUserId'),
    // The controller checked the status on the data it had, so the data is stale.
    session_not_scheduled: { code: 'conflict' },
  }),
);

// Supabase Auth error codes.
const AUTH_CODES = new Map<string, ControllerError>(
  Object.entries({
    invalid_credentials: { code: 'invalid-credentials' },
    email_exists: { code: 'email-taken' },
    user_already_exists: { code: 'email-taken' },
    weak_password: { code: 'weak-password' },
    email_address_invalid: invalid('email'),
    session_not_found: { code: 'not-signed-in' },
    session_expired: { code: 'not-signed-in' },
    refresh_token_not_found: { code: 'not-signed-in' },
    refresh_token_already_used: { code: 'not-signed-in' },
    no_authorization: { code: 'not-signed-in' },
    bad_jwt: { code: 'not-signed-in' },
  }),
);

const NETWORK_MESSAGE = /network request failed|failed to fetch|fetcherror/i;

function isAuthSessionMissing(error: ModelErrorLike): boolean {
  const cause = error.cause;
  return (
    cause !== null &&
    typeof cause === 'object' &&
    (cause as { name?: unknown }).name === 'AuthSessionMissingError'
  );
}

/** Maps any thrown value to a ControllerError. Never throws. */
export function toControllerError(cause: unknown, context: ErrorContext = {}): ControllerError {
  if (cause instanceof ControllerFailure) {
    return cause.error;
  }

  if (!isModelErrorLike(cause)) {
    if (cause instanceof Error && NETWORK_MESSAGE.test(cause.message)) {
      return { code: 'network' };
    }
    return { code: 'unknown' };
  }

  // Supabase reports transport failures with status 0 and no code of its own.
  if (cause.status === 0 || NETWORK_MESSAGE.test(cause.message)) {
    return { code: 'network' };
  }

  switch (cause.code) {
    case 'PT409':
      return { code: 'conflict' };
    case '42501':
      return { code: context.forbidden ?? 'forbidden' };
    case '22023':
      return (cause.hint !== null && INVALID_INPUT_HINTS.get(cause.hint)) || invalid();
    case '22P02':
    case '23514':
      return invalid();
    case '23503':
      return { code: 'not-found' };
    case '23505':
      return { code: 'conflict' };
    case 'username_taken':
      return { code: 'username-taken' };
    case 'auth_error':
      return { code: isAuthSessionMissing(cause) ? 'not-signed-in' : 'unknown' };
  }

  return AUTH_CODES.get(cause.code) ?? { code: 'unknown' };
}

/** Runs a change and turns every failure into { ok: false }. */
export async function runAction<T>(
  action: () => Promise<T>,
  context?: ErrorContext,
): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await action() };
  } catch (cause) {
    return { ok: false, error: toControllerError(cause, context) };
  }
}
