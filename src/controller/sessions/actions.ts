import {
  cancelSession as saveCancellation,
  createSession as saveSession,
  designateActualHost,
  type HostPositionChange,
  type Membership,
  type SessionLocationInput,
  type SessionWithLocation,
} from '@model';

import { notifyChanged } from '../core/changes';
import { requireCurrentUser } from '../core/current-user';
import { fail, runAction } from '../core/errors';
import type { ActionResult } from '../core/types';
import { activeMembershipOf, loadGroupContext } from '../groups/context';
import type { ScheduleWarning } from '../overlap/find-conflicts';
import { hostQueue, moveToEnd, moveToFront, positionChanges } from '../rotation/queue';
import { loadSchedule, sessionContext, summarizeSession } from './schedule';
import type { SessionSummary } from './summary';

export const MIN_DURATION_MINUTES = 30;
export const MAX_DURATION_MINUTES = 1440;
const ADDRESS_LENGTH = { min: 3, max: 200 };

export interface SessionDraft {
  groupId: string;
  startsAt: Date;
  /** 30 to 1440, the form suggests 240. */
  durationMinutes: number;
  /** Existing location of the group. Exactly one of locationId and newLocationAddress. */
  locationId?: string;
  /** Creates a new location of the group with this address. */
  newLocationAddress?: string;
  /** Missing = next person in the rotation. */
  plannedHostUserId?: string;
}

export interface SavedSession {
  session: SessionSummary;
  warnings: ScheduleWarning[];
}

/** Checks the form fields. Fails with 'invalid-input' and the field name. */
export function validateDraft(draft: SessionDraft): {
  startsAt: string;
  durationMinutes: number;
  location: SessionLocationInput;
} {
  if (!(draft.startsAt instanceof Date) || Number.isNaN(draft.startsAt.getTime())) {
    fail('invalid-input', 'startsAt');
  }
  if (
    !Number.isInteger(draft.durationMinutes) ||
    draft.durationMinutes < MIN_DURATION_MINUTES ||
    draft.durationMinutes > MAX_DURATION_MINUTES
  ) {
    fail('invalid-input', 'durationMinutes');
  }

  const address = draft.newLocationAddress?.trim();
  const hasId = draft.locationId !== undefined && draft.locationId !== '';
  if (hasId === (address !== undefined)) {
    fail('invalid-input', 'locationId');
  }
  if (
    address !== undefined &&
    (address.length < ADDRESS_LENGTH.min || address.length > ADDRESS_LENGTH.max)
  ) {
    fail('invalid-input', 'newLocationAddress');
  }

  return {
    startsAt: draft.startsAt.toISOString(),
    durationMinutes: draft.durationMinutes,
    location:
      address === undefined
        ? { kind: 'existing', locationId: draft.locationId as string }
        : { kind: 'new', address },
  };
}

/**
 * Host of a new session and the queue changes (E-019): the chosen person, by default the
 * front of the queue, moves to the end. Fails if that person is not willing to host.
 */
export function planBooking(
  memberships: readonly Membership[],
  plannedHostUserId: string | undefined,
): { host: Membership; changes: HostPositionChange[] } {
  const queue = hostQueue(memberships);
  const host =
    plannedHostUserId === undefined
      ? queue[0]
      : queue.find((membership) => membership.user_id === plannedHostUserId);
  if (host === undefined) {
    fail('invalid-input', 'plannedHostUserId');
  }
  return { host, changes: positionChanges(moveToEnd(queue, host.id)) };
}

/**
 * Queue changes when a session is cancelled (E-019): the planned host moves back to the
 * front, if still an active member willing to host.
 */
export function planCancellation(
  memberships: readonly Membership[],
  session: Pick<SessionWithLocation, 'planned_host_membership_id'>,
): HostPositionChange[] {
  const queue = hostQueue(memberships);
  const plannedHost = queue.find(
    (membership) => membership.id === session.planned_host_membership_id,
  );
  return plannedHost === undefined ? [] : positionChanges(moveToFront(queue, plannedHost.id));
}

function requireChangeable(session: SessionWithLocation): void {
  if (session.status === 'cancelled') {
    fail('session-cancelled');
  }
  if (session.status === 'completed') {
    fail('window-closed');
  }
}

/** Creates a session and advances the rotation in one step. Group admin only. */
export function createSession(draft: SessionDraft): Promise<ActionResult<SavedSession>> {
  return runAction(
    async () => {
      const user = await requireCurrentUser();
      const context = await loadGroupContext(draft.groupId, user);
      if (!context.isAdmin) {
        fail('not-group-admin');
      }
      const input = validateDraft(draft);
      const { host, changes } = planBooking(context.memberships, draft.plannedHostUserId);

      const created = await saveSession({
        groupId: draft.groupId,
        plannedHostMembershipId: host.id,
        ...input,
        positionChanges: changes,
      });
      notifyChanged('sessions', 'rotation');

      const session = await summarizeSession(await loadSchedule(user), created.id);
      return { session, warnings: session.warnings };
    },
    { forbidden: 'not-group-admin' },
  );
}

/**
 * Cancels an upcoming session. Nothing is deleted, the session stays visible as cancelled.
 * The planned host moves back to the front of the queue. Group admin only.
 */
export function cancelSession(sessionId: string): Promise<ActionResult<SessionSummary>> {
  return runAction(
    async () => {
      const user = await requireCurrentUser();
      const { session, context } = sessionContext(await loadSchedule(user), sessionId);
      if (!context.isAdmin) {
        fail('not-group-admin');
      }
      requireChangeable(session);
      if (new Date(session.starts_at).getTime() <= Date.now()) {
        fail('window-closed');
      }

      await saveCancellation(session, planCancellation(context.memberships, session));
      notifyChanged('sessions', 'rotation');
      return summarizeSession(await loadSchedule(user), sessionId);
    },
    { forbidden: 'not-group-admin' },
  );
}

/**
 * Substitute: another active member hosts the session. The queue stays as it is.
 * Group admin only, until the session is confirmed.
 */
export function setSubstituteHost(
  sessionId: string,
  userId: string,
): Promise<ActionResult<SessionSummary>> {
  return runAction(
    async () => {
      const user = await requireCurrentUser();
      const { session, context } = sessionContext(await loadSchedule(user), sessionId);
      if (!context.isAdmin) {
        fail('not-group-admin');
      }
      requireChangeable(session);
      const substitute = activeMembershipOf(context, userId);
      if (substitute === undefined) {
        fail('invalid-input', 'userId');
      }

      await designateActualHost(session, substitute.id);
      notifyChanged('sessions');
      return summarizeSession(await loadSchedule(user), sessionId);
    },
    { forbidden: 'not-group-admin' },
  );
}
