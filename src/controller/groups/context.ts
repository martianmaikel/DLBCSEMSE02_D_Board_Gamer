import {
  getActiveMemberProfilesForGroup,
  getGroupsForUser,
  getMembersForGroupIncludingInactive,
  type Group,
  type Membership,
} from '@model';

import type { SignedInUser } from '../core/current-user';
import { fail } from '../core/errors';
import type { NameLookup } from './members';

/** Everything the controller knows about one of the user's groups. */
export interface GroupData {
  group: Group;
  /** All memberships including inactive ones (history). */
  memberships: Membership[];
  names: NameLookup;
}

/** A group seen by the signed-in user, who is an active member. */
export interface GroupContext extends GroupData {
  me: Membership;
  isAdmin: boolean;
}

export async function loadGroupData(group: Group, user: SignedInUser): Promise<GroupData> {
  const [memberships, profiles] = await Promise.all([
    getMembersForGroupIncludingInactive(group.id),
    getActiveMemberProfilesForGroup(group.id),
  ]);
  const names = new Map(profiles.map((profile) => [profile.id, profile.username]));
  names.set(user.id, user.username);
  return { group, memberships, names };
}

export function toGroupContext(data: GroupData, user: SignedInUser): GroupContext {
  const me = data.memberships.find(
    (membership) => membership.user_id === user.id && membership.is_active,
  );
  if (me === undefined) {
    fail('forbidden');
  }
  return { ...data, me, isAdmin: data.group.admin_membership_id === me.id };
}

/** Fails with 'forbidden' if the user is no active member of the group. */
export async function loadGroupContext(groupId: string, user: SignedInUser): Promise<GroupContext> {
  const groups = await getGroupsForUser(user.id);
  const group = groups.find((candidate) => candidate.id === groupId);
  if (group === undefined) {
    fail('forbidden');
  }
  return toGroupContext(await loadGroupData(group, user), user);
}

export function activeMembershipOf(data: GroupData, userId: string): Membership | undefined {
  return data.memberships.find(
    (membership) => membership.user_id === userId && membership.is_active,
  );
}
