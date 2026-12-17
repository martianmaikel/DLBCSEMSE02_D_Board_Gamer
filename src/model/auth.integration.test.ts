import { randomUUID } from 'node:crypto';

import { getOwnProfile, ModelError, signIn, signUp, type SignUpInput } from './index';
import { supabase } from './supabase';
import { createUs2Fixtures } from './test-support/us2-fixtures';

jest.mock('./supabase', () => {
  const { createLocalSupabaseMock } = jest.requireActual<
    typeof import('./test-support/local-supabase')
  >('./test-support/local-supabase');

  return createLocalSupabaseMock();
});

let fixtures: ReturnType<typeof createUs2Fixtures>;
let attemptedEmails: Set<string>;

function registrationInput(): SignUpInput {
  const id = randomUUID();
  const email = `signup-${id}@example.com`;
  attemptedEmails.add(email);
  return { username: `Player-${id}`, email, password: randomUUID() };
}

async function listAccounts() {
  const users = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await fixtures.fixtureAdmin.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error) {
      throw error;
    }
    users.push(...data.users);
    if (data.users.length < 1000) {
      return users;
    }
  }
}

async function readRegistrationState() {
  const users = await listAccounts();
  const { data: profiles } = await fixtures.fixtureAdmin
    .from('profiles')
    .select('*')
    .order('id')
    .throwOnError();
  return { userIds: users.map((user) => user.id).sort(), profiles };
}

describe('Registration with local Supabase', () => {
  beforeEach(() => {
    fixtures = createUs2Fixtures();
    attemptedEmails = new Set();
  });

  afterEach(async () => {
    await supabase.auth.signOut();
    // Also clean up unexpected partial accounts when a rollback assertion fails.
    for (const user of await listAccounts()) {
      if (user.email && attemptedEmails.has(user.email)) {
        const { error } = await fixtures.fixtureAdmin.auth.admin.deleteUser(user.id);
        if (error) {
          throw error;
        }
      }
    }
    await fixtures.cleanup();
  });

  it('registers with metadata and an automatically created, trimmed profile', async () => {
    const input = registrationInput();
    const result = await signUp({ ...input, username: ` \t${input.username}\n ` });

    expect(result).toEqual({
      user: { id: expect.any(String), email: input.email },
      // The existing local Auth configuration has email confirmations disabled.
      requiresEmailConfirmation: false,
    });
    await expect(getOwnProfile()).resolves.toEqual({
      id: result.user.id,
      username: input.username,
    });
    const { data, error } = await fixtures.fixtureAdmin.auth.admin.getUserById(result.user.id);
    expect(error).toBeNull();
    expect(data.user?.user_metadata.username).toBe(` \t${input.username}\n `);
  });

  it.each(['', '   ', '\t\n\r'])(
    'preserves the SQLSTATE and hint for blank username %j',
    async (username) => {
      const input = registrationInput();
      const before = await readRegistrationState();

      const registration = signUp({ ...input, username });
      await expect(registration).rejects.toBeInstanceOf(ModelError);
      await expect(registration).rejects.toMatchObject({
        code: '22023',
        hint: 'username_empty',
        status: 400,
        cause: { code: '22023', hint: 'username_empty' },
      });

      expect(await readRegistrationState()).toEqual(before);
    },
  );

  it.each([{}, { username: null }])(
    'rejects missing username metadata %j even when bypassing the Model',
    async (metadata) => {
      const input = registrationInput();
      const before = await readRegistrationState();
      const { data, error } = await fixtures.anonymousClient.auth.signUp({
        email: input.email,
        password: input.password,
        options: { data: metadata },
      });

      expect(error).toMatchObject({
        name: 'AuthRetryableFetchError',
        status: 500,
        message: 'Database error saving new user',
      });
      expect(data.user).toBeNull();
      expect(await readRegistrationState()).toEqual(before);
    },
  );

  it('exposes only availability and reports a case-insensitive duplicate before registration', async () => {
    const firstInput = registrationInput();
    const first = await signUp(firstInput);
    const candidateUsername = ` \t${firstInput.username.toUpperCase()}\n `;
    const rpcArgs = { candidate_username: candidateUsername };
    await expect(supabase.rpc('is_username_available', rpcArgs)).resolves.toMatchObject({
      data: false,
      error: null,
    });
    await supabase.auth.signOut();
    await expect(
      fixtures.anonymousClient.rpc('is_username_available', rpcArgs),
    ).resolves.toMatchObject({ data: false, error: null });
    await expect(
      fixtures.anonymousClient.from('profiles').select('*').eq('id', first.user.id),
    ).resolves.toMatchObject({ data: null, error: { code: '42501' } });

    const secondInput = registrationInput();
    const before = await readRegistrationState();

    await expect(signUp({ ...secondInput, username: candidateUsername })).rejects.toMatchObject({
      name: 'ModelError',
      code: 'username_taken',
    });
    expect(await readRegistrationState()).toEqual(before);

    const second = await signUp(secondInput);
    expect(second.user.id).not.toBe(first.user.id);
    await expect(getOwnProfile()).resolves.toEqual({
      id: second.user.id,
      username: secondInput.username,
    });
  });

  it('rolls back a duplicate that is claimed after preflight and keeps the ambiguous Auth error', async () => {
    const winner = registrationInput();
    const loser = registrationInput();
    loser.username = ` \t${winner.username.toUpperCase()}\n `;
    const callAuth = supabase.auth.signUp.bind(supabase.auth);
    const registration = jest
      .spyOn(supabase.auth, 'signUp')
      .mockImplementationOnce(async (input) => {
        // The other registration gets the name after the loser's availability check.
        const { error } = await fixtures.anonymousClient.auth.signUp({
          email: winner.email,
          password: winner.password,
          options: { data: { username: winner.username } },
        });
        expect(error).toBeNull();
        return callAuth(input);
      });
    const before = await readRegistrationState();

    try {
      await expect(signUp(loser)).rejects.toMatchObject({
        name: 'ModelError',
        code: 'auth_error',
        status: 500,
        cause: { name: 'AuthRetryableFetchError' },
      });
      expect(registration).toHaveBeenCalledTimes(1);
    } finally {
      registration.mockRestore();
    }

    const winnerAccount = (await listAccounts()).find((user) => user.email === winner.email);
    expect(winnerAccount).toBeDefined();
    const after = await readRegistrationState();
    expect(after.userIds).toEqual([...before.userIds, winnerAccount?.id].sort());
    expect(after.profiles).toHaveLength(before.profiles.length + 1);
    expect(after.profiles).toEqual(
      expect.arrayContaining([
        ...before.profiles,
        { id: winnerAccount?.id, username: winner.username },
      ]),
    );
    await expect(signUp({ ...loser, username: `Retry-${randomUUID()}` })).resolves.toMatchObject({
      user: { email: loser.email },
    });
  });

  it('normalizes missing sessions and preserves the Auth code for invalid credentials', async () => {
    await expect(getOwnProfile()).rejects.toMatchObject({
      name: 'ModelError',
      code: 'auth_error',
      cause: { name: 'AuthSessionMissingError' },
    });

    const input = registrationInput();
    const login = signIn(input.email, input.password);
    await expect(login).rejects.toBeInstanceOf(ModelError);
    await expect(login).rejects.toMatchObject({
      code: 'invalid_credentials',
      status: 400,
      cause: { code: 'invalid_credentials' },
    });
  });
});
