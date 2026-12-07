import { ModelError, modelRequest } from './model-error';
import { supabase } from './supabase';

export type AuthUser = {
  id: string;
  email: string | undefined;
};

export type SignUpInput = {
  username: string;
  email: string;
  password: string;
};

export type SignUpResult = {
  user: AuthUser;
  requiresEmailConfirmation: boolean;
};

export async function signUp({ username, email, password }: SignUpInput): Promise<SignUpResult> {
  const available = await modelRequest(
    () => supabase.rpc('is_username_available', { candidate_username: username }),
    'boolean',
    'Username availability returned no result',
  );
  if (!available) {
    throw new ModelError('username_taken', 'Username is already taken');
  }

  const data = await modelRequest(
    () =>
      supabase.auth.signUp({
        email,
        password,
        options: { data: { username } },
      }),
    'row',
    'Sign-up returned no data',
    'auth_error',
  );

  if (!data.user?.id) {
    throw new ModelError('unexpected_response', 'Sign-up returned no user');
  }
  if (data.session === undefined) {
    throw new ModelError('unexpected_response', 'Sign-up returned no session result');
  }

  return {
    user: { id: data.user.id, email: data.user.email },
    requiresEmailConfirmation: data.session === null,
  };
}

export async function signIn(email: string, password: string): Promise<AuthUser> {
  const data = await modelRequest(
    () => supabase.auth.signInWithPassword({ email, password }),
    'row',
    'Sign-in returned no data',
    'auth_error',
  );

  if (!data.user?.id) {
    throw new ModelError('unexpected_response', 'Sign-in returned no user');
  }
  if (!data.session) {
    throw new ModelError('unexpected_response', 'Sign-in returned no session');
  }

  return {
    id: data.user.id,
    email: data.user.email,
  };
}
