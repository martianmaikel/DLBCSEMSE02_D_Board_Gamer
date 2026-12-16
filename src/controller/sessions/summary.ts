import type { Membership, SessionWithLocation } from '@model';

import { addMinutes } from '../core/time';
import type { UserRef } from '../core/types';
import type { GroupData } from '../groups/context';
import { toUserRef } from '../groups/members';
import type { ScheduleEntry, ScheduleWarning } from '../overlap/find-conflicts';

export type SessionStatus =
  | 'planned' // created, not confirmed yet (also if the time is over)
  | 'completed' // confirmed by the host
  | 'cancelled';

export interface SessionSummary {
  id: string;
  groupId: string;
  groupName: string;
  startsAt: Date;
  endsAt: Date;
  location: { id: string; label: string; address: string };
  /** From the rotation, never changes. null only for sessions created before E-009. */
  plannedHost: UserRef | null;
  /** Actual host: substitute or planned host. null if that person has left the group. */
  host: UserRef | null;
  status: SessionStatus;
  cancelReason: string | null;
  myParticipation: 'attending' | 'opted-out';
  participantCount: number;
  lateReportCount: number;
  warnings: ScheduleWarning[];
}

// Sessions from before the duration became mandatory have none. Default of the form.
export const LEGACY_DURATION_MINUTES = 240;

const STATUS: Record<SessionWithLocation['status'], SessionStatus> = {
  scheduled: 'planned',
  completed: 'completed',
  cancelled: 'cancelled',
};

export function sessionStatus(session: SessionWithLocation): SessionStatus {
  return STATUS[session.status];
}

export function sessionTimes(session: SessionWithLocation): { startsAt: Date; endsAt: Date } {
  const startsAt = new Date(session.starts_at);
  return {
    startsAt,
    endsAt: addMinutes(startsAt, session.duration_minutes ?? LEGACY_DURATION_MINUTES),
  };
}

/** Who will be or was host: substitute if designated, otherwise the planned host. */
export function hostMembershipId(session: SessionWithLocation): string | null {
  return session.actual_host_membership_id ?? session.planned_host_membership_id;
}

/** Participation of the signed-in user, from the model's participant list (E-015). */
export interface Participation {
  participants: readonly Membership[];
  myMembershipId: string;
}

export function isAttending(participation: Participation): boolean {
  return participation.participants.some(
    (participant) => participant.id === participation.myMembershipId,
  );
}

export function toScheduleEntry(
  session: SessionWithLocation,
  data: GroupData,
  attending: boolean,
): ScheduleEntry {
  return {
    sessionId: session.id,
    groupId: session.group_id,
    groupName: data.group.name,
    ...sessionTimes(session),
    counts: session.status !== 'cancelled' && attending,
  };
}

export function toSessionSummary(
  session: SessionWithLocation,
  data: GroupData,
  participation: Participation,
  warnings: ScheduleWarning[],
): SessionSummary {
  const membershipById = (id: string | null): Membership | undefined =>
    id === null ? undefined : data.memberships.find((membership) => membership.id === id);
  const planned = membershipById(session.planned_host_membership_id);
  const host = membershipById(hostMembershipId(session));

  return {
    id: session.id,
    groupId: session.group_id,
    groupName: data.group.name,
    ...sessionTimes(session),
    // The model has no location names yet, the address serves as label.
    location: {
      id: session.location.id,
      label: session.location.address,
      address: session.location.address,
    },
    plannedHost: planned === undefined ? null : toUserRef(planned, data.names),
    host: host === undefined || !host.is_active ? null : toUserRef(host, data.names),
    status: sessionStatus(session),
    cancelReason: null, // not stored by the model yet
    myParticipation: isAttending(participation) ? 'attending' : 'opted-out',
    participantCount: participation.participants.length,
    lateReportCount: 0, // story 6 not implemented yet
    warnings,
  };
}
