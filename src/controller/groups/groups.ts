import { createGroup as saveGroup, leaveGroup as saveLeave, type Membership } from '@model';

import { notifyChanged } from '../core/changes';
import { requireCurrentUser, type SignedInUser } from '../core/current-user';
import { fail, runAction } from '../core/errors';
import type { ActionResult, GroupRole, Loadable } from '../core/types';
import { useLoadable } from '../core/use-loadable';
import { loadSchedule, summarizeSessions, type Schedule } from '../sessions/schedule';
import { hostMembershipId, type SessionSummary } from '../sessions/summary';
import { loadGroupContext, toGroupContext, type GroupContext, type GroupData } from './context';
import { compareBySeniority, toGroupMember, type GroupMember } from './members';

export const GROUP_NAME_LENGTH = { min: 1, max: 50 };

export interface GroupSummary {
  id: string;
  name: string;
  myRole: GroupRole;
  memberCount: number;
  nextSession: SessionSummary | null;
}

export interface RemovedUser {
  userId: string;
  username: string | null;
  removedAt: Date;
  rejoinAllowed: boolean;
}

export interface GroupDetails {
  id: string;
  name: string;
  myRole: GroupRole;
  canEdit: boolean;
  /** Admin first, then by seniority. */
  members: GroupMember[];
  /** Who would take over if the admin left. null if nobody else is in the group. */
  successorIfAdminLeaves: GroupMember | null;
  /** Always [] for now: the model cannot remove members yet. */
  removedUsers: RemovedUser[];
}

export interface MembershipChange {
  /** Set if the admin role moved to someone else. */
  newAdmin: GroupMember | null;
  /** Upcoming sessions that lost their host and need a substitute. */
  sessionsWithoutHost: SessionSummary[];
}

/** Validated group name, trimmed. */
export function validateGroupName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < GROUP_NAME_LENGTH.min || trimmed.length > GROUP_NAME_LENGTH.max) {
    fail('invalid-input', 'name');
  }
  return trimmed;
}

const isActive = (membership: Membership) => membership.is_active;

/** Default successor: earliest current membership other than the leaving one. */
export function defaultSuccessor(
  memberships: readonly Membership[],
  leavingId: string,
): Membership | null {
  return (
    memberships
      .filter((membership) => membership.is_active && membership.id !== leavingId)
      .sort(compareBySeniority)[0] ?? null
  );
}

/**
 * Successor for a leaving admin: the chosen person or the default. null only if the admin
 * is the last member. Fails if the chosen person is no other active member.
 */
export function chooseSuccessor(
  context: GroupContext,
  successorUserId: string | undefined,
): Membership | null {
  if (successorUserId === undefined) {
    return defaultSuccessor(context.memberships, context.me.id);
  }
  const chosen = context.memberships.find(
    (membership) =>
      membership.is_active &&
      membership.user_id === successorUserId &&
      membership.id !== context.me.id,
  );
  if (chosen === undefined) {
    fail('invalid-input', 'successorUserId');
  }
  return chosen;
}

export function buildGroupDetails(context: GroupContext): GroupDetails {
  const member = (membership: Membership) =>
    toGroupMember(membership, context.group, context.names);
  const active = context.memberships.filter(isActive).sort(compareBySeniority);
  const admin = active.filter((membership) => membership.id === context.group.admin_membership_id);
  const others = active.filter((membership) => membership.id !== context.group.admin_membership_id);
  const successor = defaultSuccessor(context.memberships, context.group.admin_membership_id ?? '');

  return {
    id: context.group.id,
    name: context.group.name,
    myRole: context.isAdmin ? 'admin' : 'member',
    canEdit: context.isAdmin,
    members: [...admin, ...others].map(member),
    successorIfAdminLeaves: successor === null ? null : member(successor),
    removedUsers: [],
  };
}

/** Next planned session of the group that has not started yet. */
export function nextSessionId(schedule: Schedule, groupId: string, now: Date): string | null {
  const upcoming = schedule.sessions
    .map(({ session }) => session)
    .filter(
      (session) =>
        session.group_id === groupId &&
        session.status === 'scheduled' &&
        new Date(session.starts_at).getTime() >= now.getTime(),
    )
    .sort((a, b) => new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime());
  return upcoming[0]?.id ?? null;
}

export async function loadMyGroups(): Promise<GroupSummary[]> {
  const schedule = await loadSchedule(await requireCurrentUser());
  const now = new Date();
  const next = new Map(
    schedule.groups.map((data) => [data.group.id, nextSessionId(schedule, data.group.id, now)]),
  );
  const ids = [...next.values()].filter((id): id is string => id !== null);
  const summaries = new Map(
    (await summarizeSessions(schedule, ids)).map((summary) => [summary.id, summary]),
  );

  return schedule.groups
    .map((data: GroupData) => {
      const context = toGroupContext(data, schedule.user);
      const nextId = next.get(data.group.id) ?? null;
      return {
        id: data.group.id,
        name: data.group.name,
        myRole: context.isAdmin ? 'admin' : 'member',
        memberCount: data.memberships.filter(isActive).length,
        nextSession: nextId === null ? null : (summaries.get(nextId) ?? null),
      } satisfies GroupSummary;
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

async function loadGroupDetails(groupId: string): Promise<GroupDetails> {
  return buildGroupDetails(await loadGroupContext(groupId, await requireCurrentUser()));
}

/** All groups of the signed-in user, alphabetically. */
export function useMyGroups(): Loadable<GroupSummary[]> {
  return useLoadable(loadMyGroups, '', ['groups', 'members', 'sessions']);
}

export function useGroup(groupId: string): Loadable<GroupDetails> {
  return useLoadable(() => loadGroupDetails(groupId), groupId, ['groups', 'members', 'rotation']);
}

/** Creates a group. The creator becomes its admin. */
export function createGroup(name: string): Promise<ActionResult<GroupSummary>> {
  return runAction(async () => {
    await requireCurrentUser();
    const group = await saveGroup(validateGroupName(name));
    notifyChanged('groups');
    return { id: group.id, name: group.name, myRole: 'admin', memberCount: 1, nextSession: null };
  });
}

/** Upcoming planned sessions the leaving member was going to host, shown without host. */
async function sessionsHostedBy(
  schedule: Schedule,
  groupId: string,
  membershipId: string,
): Promise<SessionSummary[]> {
  const now = Date.now();
  const ids = schedule.sessions
    .map(({ session }) => session)
    .filter(
      (session) =>
        session.group_id === groupId &&
        session.status === 'scheduled' &&
        hostMembershipId(session) === membershipId &&
        new Date(session.starts_at).getTime() >= now,
    )
    .map((session) => session.id);
  const summaries = await summarizeSessions(schedule, ids);
  return summaries.map((summary) => ({ ...summary, host: null }));
}

/**
 * Leaves the group. Nothing is deleted except when the last member leaves: then the whole
 * group goes. A leaving admin hands over to successorUserId or the default successor.
 */
export function leaveGroup(
  groupId: string,
  options: { successorUserId?: string } = {},
): Promise<ActionResult<MembershipChange>> {
  return runAction(async () => {
    const user: SignedInUser = await requireCurrentUser();
    const schedule = await loadSchedule(user);
    const data = schedule.groups.find((candidate) => candidate.group.id === groupId);
    if (data === undefined) {
      fail('forbidden');
    }
    const context = toGroupContext(data, user);
    if (!context.isAdmin && options.successorUserId !== undefined) {
      fail('invalid-input', 'successorUserId');
    }
    const successor = context.isAdmin ? chooseSuccessor(context, options.successorUserId) : null;

    // Read before leaving: afterwards the group is no longer visible.
    const orphaned = await sessionsHostedBy(schedule, groupId, context.me.id);

    const result = await saveLeave({
      groupId,
      expectedJoinedAt: context.me.joined_at,
      expectedAdminMembershipId: context.group.admin_membership_id,
      successorMembershipId: successor?.id ?? null,
    });
    notifyChanged('groups', 'members', 'rotation', 'sessions');

    if (result.groupDeleted) {
      return { newAdmin: null, sessionsWithoutHost: [] };
    }
    return {
      newAdmin:
        successor === null
          ? null
          : { ...toGroupMember(successor, context.group, context.names), role: 'admin' },
      sessionsWithoutHost: orphaned,
    };
  });
}
