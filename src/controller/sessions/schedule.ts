import {
  getGroupsForUser,
  getSessionParticipants,
  getSessionsForGroup,
  type Membership,
  type SessionWithLocation,
} from '@model';

import type { SignedInUser } from '../core/current-user';
import { fail } from '../core/errors';
import {
  activeMembershipOf,
  loadGroupData,
  toGroupContext,
  type GroupContext,
  type GroupData,
} from '../groups/context';
import { findConflicts } from '../overlap/find-conflicts';
import { isAttending, toScheduleEntry, toSessionSummary, type SessionSummary } from './summary';

export interface ScheduledSession {
  session: SessionWithLocation;
  data: GroupData;
}

/** All sessions of all groups of the signed-in user, with the group data around them. */
export interface Schedule {
  user: SignedInUser;
  groups: GroupData[];
  sessions: ScheduledSession[];
}

/**
 * Loads the user's whole schedule. The model has no getSessionsForUser() yet, so this reads
 * group by group (requested in model-anforderungen.md).
 */
export async function loadSchedule(user: SignedInUser): Promise<Schedule> {
  const groups = await getGroupsForUser(user.id);
  const loaded = await Promise.all(
    groups.map(async (group) => {
      const [data, sessions] = await Promise.all([
        loadGroupData(group, user),
        getSessionsForGroup(group.id),
      ]);
      return { data, sessions };
    }),
  );

  return {
    user,
    groups: loaded.map(({ data }) => data),
    sessions: loaded.flatMap(({ data, sessions }) =>
      sessions.map((session) => ({ session, data })),
    ),
  };
}

/** The session and its group as seen by the user. Fails with 'not-found' if not visible. */
export function sessionContext(
  schedule: Schedule,
  sessionId: string,
): { session: SessionWithLocation; context: GroupContext } {
  const entry = schedule.sessions.find(({ session }) => session.id === sessionId);
  if (entry === undefined) {
    fail('not-found');
  }
  return { session: entry.session, context: toGroupContext(entry.data, schedule.user) };
}

/**
 * Summaries of the requested sessions including E1 warnings against all other sessions.
 * Participant lists are read only where needed: for the requested sessions and for sessions
 * involved in a warning, because a personal cancellation removes the warning.
 */
export async function summarizeSessions(
  schedule: Schedule,
  sessionIds: readonly string[],
): Promise<SessionSummary[]> {
  const optimistic = findConflicts(
    schedule.sessions.map(({ session, data }) => toScheduleEntry(session, data, true)),
  );
  const needed = new Set([...sessionIds, ...optimistic.keys()]);

  const participants = new Map<string, Membership[]>(
    await Promise.all(
      [...needed].map(async (id) => [id, await getSessionParticipants(id)] as const),
    ),
  );

  const myMembershipId = (data: GroupData): string => {
    const me = activeMembershipOf(data, schedule.user.id);
    if (me === undefined) {
      fail('forbidden');
    }
    return me.id;
  };
  const participationOf = (session: SessionWithLocation, data: GroupData) => ({
    participants: participants.get(session.id) ?? [],
    myMembershipId: myMembershipId(data),
  });

  const warnings = findConflicts(
    schedule.sessions.map(({ session, data }) =>
      toScheduleEntry(
        session,
        data,
        !participants.has(session.id) || isAttending(participationOf(session, data)),
      ),
    ),
  );

  return sessionIds.map((id) => {
    const entry = schedule.sessions.find(({ session }) => session.id === id);
    if (entry === undefined) {
      fail('not-found');
    }
    return toSessionSummary(
      entry.session,
      entry.data,
      participationOf(entry.session, entry.data),
      warnings.get(id) ?? [],
    );
  });
}

export async function summarizeSession(
  schedule: Schedule,
  sessionId: string,
): Promise<SessionSummary> {
  const [summary] = await summarizeSessions(schedule, [sessionId]);
  return summary;
}
