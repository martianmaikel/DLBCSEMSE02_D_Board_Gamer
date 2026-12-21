// Shared types of the public controller API. See docs/controller-schnittstelle.md.

/** Result of every reading hook. */
export type LoadState<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T; refreshing: boolean }
  | { status: 'error'; error: ControllerError };

/** Reading hooks additionally offer reload(). */
export type Loadable<T> = LoadState<T> & { reload(): void };

/** Result of every changing function. Never throws. */
export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ControllerError };

export type ControllerErrorCode =
  // Account
  | 'invalid-credentials'
  | 'username-taken'
  | 'email-taken'
  | 'weak-password'
  // Permissions
  | 'not-signed-in'
  | 'forbidden'
  | 'not-group-admin'
  // Invites
  | 'invite-invalid'
  | 'invite-expired'
  | 'join-blocked'
  // Sessions
  | 'session-cancelled'
  | 'window-closed'
  // General
  | 'conflict'
  | 'invalid-input'
  | 'not-found'
  | 'network'
  | 'unknown';

export interface ControllerError {
  code: ControllerErrorCode;
  /** Only for 'invalid-input': the affected input field, e.g. 'username'. */
  field?: string;
}

export type GroupRole = 'admin' | 'member';

export interface UserRef {
  userId: string;
  /**
   * null if the name is not visible: the person has no profile yet or has left all groups
   * shared with the signed-in user. The view shows a placeholder.
   */
  username: string | null;
}
