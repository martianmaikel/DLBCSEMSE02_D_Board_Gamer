/// <reference types="jest" />

import { getOwnProfile, ModelError, signIn, signUp } from './index';

const mockRpc = jest.fn();
const mockGetUser = jest.fn();
const mockSignInWithPassword = jest.fn();
const mockSignUp = jest.fn();

jest.mock('./supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    auth: {
      getUser: () => mockGetUser(),
      signUp: (input: unknown) => mockSignUp(input),
      signInWithPassword: (credentials: { email: string; password: string }) =>
        mockSignInWithPassword(credentials),
    },
  },
}));

describe('signUp', () => {
  const input = { username: 'Player', email: 'player@example.com', password: 'test-password' };

  beforeEach(() => {
    mockSignUp.mockReset();
    mockRpc.mockReset().mockResolvedValue({ data: true, error: null });
  });

  it.each([
    { session: { access_token: 'test-access-token' }, requiresEmailConfirmation: false },
    { session: null, requiresEmailConfirmation: true },
  ])(
    'returns registration with requiresEmailConfirmation=$requiresEmailConfirmation',
    async (testCase) => {
      mockSignUp.mockResolvedValue({
        data: {
          user: { id: 'user-1', email: input.email, user_metadata: { username: input.username } },
          session: testCase.session,
        },
        error: null,
      });

      await expect(signUp(input)).resolves.toEqual({
        user: { id: 'user-1', email: input.email },
        requiresEmailConfirmation: testCase.requiresEmailConfirmation,
      });
      expect(mockRpc).toHaveBeenCalledWith('is_username_available', {
        candidate_username: input.username,
      });
      expect(mockSignUp).toHaveBeenCalledWith({
        email: input.email,
        password: input.password,
        options: { data: { username: input.username } },
      });
    },
  );

  it('reports an occupied username without calling Auth', async () => {
    mockRpc.mockResolvedValue({ data: false, error: null });

    await expect(signUp(input)).rejects.toMatchObject({
      name: 'ModelError',
      code: 'username_taken',
    });
    expect(mockSignUp).not.toHaveBeenCalled();
  });

  it('retains the original diagnostics of an ambiguous Auth error after preflight', async () => {
    const error = Object.assign(new Error('Database error saving new user'), { status: 500 });
    mockSignUp.mockResolvedValue({ data: { user: null, session: null }, error });

    await expect(signUp(input)).rejects.toMatchObject({
      name: 'ModelError',
      code: 'auth_error',
      status: 500,
      cause: error,
    });
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it('does not classify a failed preflight as an occupied username', async () => {
    const cause = new TypeError('Network request failed');
    mockRpc.mockRejectedValue(cause);

    await expect(signUp(input)).rejects.toMatchObject({ code: 'request_failed', cause });
    expect(mockSignUp).not.toHaveBeenCalled();
  });

  it('does not classify a failed Auth request as an occupied username', async () => {
    const cause = new TypeError('Network request failed');
    mockSignUp.mockRejectedValue(cause);

    await expect(signUp(input)).rejects.toMatchObject({ code: 'auth_error', cause });
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, { data: null, error: null }, { data: 'false', error: null }])(
    'rejects invalid availability response %j',
    async (response) => {
      mockRpc.mockResolvedValue(response);

      await expect(signUp(input)).rejects.toMatchObject({ code: 'unexpected_response' });
      expect(mockSignUp).not.toHaveBeenCalled();
    },
  );

  it('preserves a coded Auth signup failure', async () => {
    const error = { code: 'weak_password', message: 'Password is too weak', status: 422 };
    mockSignUp.mockResolvedValue({ data: { user: null, session: null }, error });

    await expect(signUp(input)).rejects.toMatchObject({ ...error, cause: error });
  });

  it('rejects a response without a user', async () => {
    mockSignUp.mockResolvedValue({ data: { user: null, session: null }, error: null });

    await expect(signUp(input)).rejects.toMatchObject({
      code: 'unexpected_response',
      message: 'Sign-up returned no user',
    });
  });
});

describe('signIn', () => {
  beforeEach(() => {
    mockSignInWithPassword.mockReset();
  });

  it('returns the signed-in user without exposing the session', async () => {
    mockSignInWithPassword.mockResolvedValue({
      data: {
        user: {
          id: 'user-1',
          email: 'player@example.com',
          role: 'authenticated',
        },
        session: {
          access_token: 'test-access-token',
        },
      },
      error: null,
    });

    const user = await signIn('player@example.com', 'test-password');

    expect(user).toEqual({
      id: 'user-1',
      email: 'player@example.com',
    });
    expect(mockSignInWithPassword).toHaveBeenCalledWith({
      email: 'player@example.com',
      password: 'test-password',
    });
  });

  it('throws the authentication error when sign-in fails', async () => {
    const error = Object.assign(new Error('Invalid login credentials'), {
      code: 'invalid_credentials',
      status: 400,
    });

    mockSignInWithPassword.mockResolvedValue({
      data: { user: null, session: null },
      error,
    });

    const attempt = signIn('player@example.com', 'wrong-password');
    await expect(attempt).rejects.toBeInstanceOf(ModelError);
    await expect(attempt).rejects.toMatchObject({
      code: 'invalid_credentials',
      message: error.message,
      status: 400,
      cause: error,
    });
  });

  it('rejects a response without a user', async () => {
    mockSignInWithPassword.mockResolvedValue({
      data: { user: null, session: null },
      error: null,
    });

    await expect(signIn('player@example.com', 'test-password')).rejects.toMatchObject({
      code: 'unexpected_response',
      message: 'Sign-in returned no user',
    });
  });
});

describe('getOwnProfile authentication', () => {
  beforeEach(() => {
    mockGetUser.mockReset();
  });

  it('normalizes a missing Auth session', async () => {
    const error = Object.assign(new Error('Auth session missing'), { status: 400 });
    mockGetUser.mockResolvedValue({ data: { user: null }, error });

    await expect(getOwnProfile()).rejects.toMatchObject({
      code: 'auth_error',
      status: 400,
      cause: error,
    });
  });

  it('rejects a response without a user before querying profiles', async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    await expect(getOwnProfile()).rejects.toMatchObject({ code: 'unexpected_response' });
  });
});
