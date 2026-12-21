import {
  saveHostPositions,
  setHostingWillingness as saveHostingWillingness,
  type Membership,
} from '@model';

import { notifyChanged } from '../core/changes';
import { requireCurrentUser } from '../core/current-user';
import { fail, runAction } from '../core/errors';
import type { ActionResult, Loadable } from '../core/types';
import { useLoadable } from '../core/use-loadable';
import { loadGroupContext, type GroupContext } from '../groups/context';
import { compareBySeniority, toGroupMember, type GroupMember } from '../groups/members';
import { hostQueue, positionChanges } from './queue';

export interface HostRotation {
  /** Queue, front = next host. Only members willing to host. */
  order: GroupMember[];
  /** order[0], null if nobody is willing. */
  nextHost: GroupMember | null;
  /** Active members without willingness, by seniority. */
  notWilling: GroupMember[];
  /** Group admin: may reorder. */
  canEdit: boolean;
}

export function buildHostRotation(context: GroupContext): HostRotation {
  const member = (membership: Membership) =>
    toGroupMember(membership, context.group, context.names);
  const order = hostQueue(context.memberships).map(member);

  return {
    order,
    nextHost: order[0] ?? null,
    notWilling: context.memberships
      .filter((membership) => membership.is_active && !membership.willing_to_host)
      .sort(compareBySeniority)
      .map(member),
    canEdit: context.isAdmin,
  };
}

async function loadHostRotation(groupId: string): Promise<HostRotation> {
  const user = await requireCurrentUser();
  return buildHostRotation(await loadGroupContext(groupId, user));
}

export function useHostRotation(groupId: string): Loadable<HostRotation> {
  return useLoadable(() => loadHostRotation(groupId), groupId, ['rotation', 'members']);
}

/** Changes the own willingness to host. Every member for themselves. */
export function setHostingWillingness(
  groupId: string,
  willing: boolean,
): Promise<ActionResult<HostRotation>> {
  return runAction(async () => {
    const user = await requireCurrentUser();
    const context = await loadGroupContext(groupId, user);
    if (context.me.willing_to_host === willing) {
      return buildHostRotation(context);
    }

    await saveHostingWillingness({
      groupId,
      newWillingness: willing,
      expectedWillingness: context.me.willing_to_host,
    });
    notifyChanged('rotation', 'members');
    return loadHostRotation(groupId);
  });
}

/**
 * Checks that userIds names every member of the queue exactly once and returns the
 * memberships in that order.
 */
export function orderFromUserIds(
  queue: readonly Membership[],
  userIds: readonly string[],
): Membership[] {
  const byUser = new Map(queue.map((membership) => [membership.user_id, membership]));
  if (userIds.length !== queue.length || new Set(userIds).size !== userIds.length) {
    fail('invalid-input', 'userIds');
  }
  return userIds.map((userId) => byUser.get(userId) ?? fail('invalid-input', 'userIds'));
}

/** New queue order. Group admin only, userIds = exactly all members willing to host. */
export function reorderHosts(
  groupId: string,
  userIds: readonly string[],
): Promise<ActionResult<HostRotation>> {
  return runAction(
    async () => {
      const user = await requireCurrentUser();
      const context = await loadGroupContext(groupId, user);
      if (!context.isAdmin) {
        fail('not-group-admin');
      }

      const changes = positionChanges(orderFromUserIds(hostQueue(context.memberships), userIds));
      if (changes.length === 0) {
        return buildHostRotation(context);
      }

      await saveHostPositions(groupId, changes);
      notifyChanged('rotation');
      return loadHostRotation(groupId);
    },
    { forbidden: 'not-group-admin' },
  );
}
