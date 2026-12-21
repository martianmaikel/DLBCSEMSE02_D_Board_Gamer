import { getOwnProfile } from '@model';

import { fail } from './errors';

export interface SignedInUser {
  id: string;
  username: string;
}

/**
 * The signed-in user. Fails with 'not-signed-in' without a session.
 *
 * The model has no getCurrentUser() yet, so the ID comes from the own profile. Accounts
 * created before profiles existed (E-013) have none and cannot use the app until they save
 * a username. Requested from the model: model-anforderungen.md.
 */
export async function requireCurrentUser(): Promise<SignedInUser> {
  const profile = await getOwnProfile();
  if (profile === null) {
    fail('invalid-input', 'username');
  }
  return { id: profile.id, username: profile.username };
}
