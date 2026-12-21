import type { Group, Membership } from '@model';

import type { GroupRole, UserRef } from '../core/types';

export interface GroupMember extends UserRef {
  joinedAt: Date; // start of the current membership, new after rejoining
  role: GroupRole;
  willingToHost: boolean;
}

/** Usernames by user ID, as far as visible to the signed-in user. */
export type NameLookup = ReadonlyMap<string, string>;

// Memberships from before E-009 may lack joined_at. They count as the oldest ones.
const UNKNOWN_JOIN_DATE = new Date(0);

export function joinedAtOf(membership: Membership): Date {
  return membership.joined_at === null ? UNKNOWN_JOIN_DATE : new Date(membership.joined_at);
}

export function toUserRef(membership: Membership, names: NameLookup): UserRef {
  return { userId: membership.user_id, username: names.get(membership.user_id) ?? null };
}

export function toGroupMember(
  membership: Membership,
  group: Pick<Group, 'admin_membership_id'>,
  names: NameLookup,
): GroupMember {
  return {
    ...toUserRef(membership, names),
    joinedAt: joinedAtOf(membership),
    role: membership.id === group.admin_membership_id ? 'admin' : 'member',
    willingToHost: membership.willing_to_host,
  };
}

/** Earliest current membership first, ties by smaller user ID (rule for the successor). */
export function compareBySeniority(a: Membership, b: Membership): number {
  const byJoin = joinedAtOf(a).getTime() - joinedAtOf(b).getTime();
  if (byJoin !== 0) {
    return byJoin;
  }
  return a.user_id < b.user_id ? -1 : a.user_id > b.user_id ? 1 : 0;
}
