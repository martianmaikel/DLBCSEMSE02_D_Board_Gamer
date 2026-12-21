import { ControllerFailure, fail, runAction, toControllerError } from './errors';

// Same shape as ModelError from @model, without loading the Supabase client.
function modelError(
  code: string,
  options: { hint?: string | null; status?: number; cause?: unknown; message?: string } = {},
): Error {
  return Object.assign(new Error(options.message ?? 'model failure'), {
    name: 'ModelError',
    code,
    hint: options.hint ?? null,
    status: options.status,
    cause: options.cause,
  });
}

describe('toControllerError', () => {
  it('passes controller failures through', () => {
    expect(toControllerError(new ControllerFailure({ code: 'window-closed' }))).toEqual({
      code: 'window-closed',
    });
  });

  it('maps stale data to conflict', () => {
    expect(toControllerError(modelError('PT409'))).toEqual({ code: 'conflict' });
  });

  it('maps a missing permission according to the context', () => {
    expect(toControllerError(modelError('42501'))).toEqual({ code: 'forbidden' });
    expect(toControllerError(modelError('42501'), { forbidden: 'not-group-admin' })).toEqual({
      code: 'not-group-admin',
    });
  });

  it.each([
    ['group_name_empty', { code: 'invalid-input', field: 'name' }],
    ['session_duration_invalid', { code: 'invalid-input', field: 'durationMinutes' }],
    ['location_foreign', { code: 'invalid-input', field: 'locationId' }],
    ['successor_invalid', { code: 'invalid-input', field: 'successorUserId' }],
    ['session_not_scheduled', { code: 'conflict' }],
  ])('maps 22023 with hint %s', (hint, expected) => {
    expect(toControllerError(modelError('22023', { hint }))).toEqual(expected);
  });

  it('maps 22023 with an unknown or missing hint to invalid-input without field', () => {
    expect(toControllerError(modelError('22023', { hint: 'something_new' }))).toEqual({
      code: 'invalid-input',
    });
    expect(toControllerError(modelError('22023', { hint: 'constructor' }))).toEqual({
      code: 'invalid-input',
    });
    expect(toControllerError(modelError('22023'))).toEqual({ code: 'invalid-input' });
  });

  it.each([
    ['22P02', 'invalid-input'],
    ['23514', 'invalid-input'],
    ['23503', 'not-found'],
    ['23505', 'conflict'],
    ['username_taken', 'username-taken'],
    ['invalid_credentials', 'invalid-credentials'],
    ['email_exists', 'email-taken'],
    ['user_already_exists', 'email-taken'],
    ['weak_password', 'weak-password'],
    ['session_expired', 'not-signed-in'],
    ['request_failed', 'unknown'],
  ])('maps code %s to %s', (code, expected) => {
    expect(toControllerError(modelError(code)).code).toBe(expected);
  });

  it('recognizes a missing auth session', () => {
    const cause = Object.assign(new Error('Auth session missing!'), {
      name: 'AuthSessionMissingError',
    });
    expect(toControllerError(modelError('auth_error', { status: 400, cause }))).toEqual({
      code: 'not-signed-in',
    });
    expect(toControllerError(modelError('auth_error', { status: 500 }))).toEqual({
      code: 'unknown',
    });
  });

  it('recognizes transport failures', () => {
    expect(toControllerError(modelError('request_failed', { status: 0 }))).toEqual({
      code: 'network',
    });
    expect(
      toControllerError(
        modelError('request_failed', { message: 'TypeError: Network request failed' }),
      ),
    ).toEqual({ code: 'network' });
    expect(toControllerError(new TypeError('Network request failed'))).toEqual({
      code: 'network',
    });
  });

  it('maps everything else to unknown', () => {
    expect(toControllerError(new Error('boom'))).toEqual({ code: 'unknown' });
    expect(toControllerError('boom')).toEqual({ code: 'unknown' });
    expect(toControllerError(undefined)).toEqual({ code: 'unknown' });
  });
});

describe('runAction', () => {
  it('wraps the result', async () => {
    await expect(runAction(async () => 42)).resolves.toEqual({ ok: true, data: 42 });
  });

  it('never throws', async () => {
    await expect(runAction(async () => fail('invalid-input', 'name'))).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-input', field: 'name' },
    });
    await expect(
      runAction(
        async () => {
          throw modelError('42501');
        },
        { forbidden: 'not-group-admin' },
      ),
    ).resolves.toEqual({ ok: false, error: { code: 'not-group-admin' } });
  });
});
