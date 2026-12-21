import type { HostPositionChange, Membership } from '@model';

import { compareBySeniority } from '../groups/members';

/**
 * Host queue of a group (E-019). Front = next host for a new session.
 * Only active members willing to host are in the queue. Members with a position come first,
 * by position. Members without one (willingness switched on, the model assigns no position
 * yet) follow by seniority.
 */
export function hostQueue(memberships: readonly Membership[]): Membership[] {
  return memberships
    .filter((membership) => membership.is_active && membership.willing_to_host)
    .sort((a, b) => {
      if (a.host_position !== null && b.host_position !== null) {
        return a.host_position - b.host_position;
      }
      if (a.host_position !== null) {
        return -1;
      }
      if (b.host_position !== null) {
        return 1;
      }
      return compareBySeniority(a, b);
    });
}

export function moveToEnd(queue: readonly Membership[], membershipId: string): Membership[] {
  const member = queue.find((candidate) => candidate.id === membershipId);
  if (member === undefined) {
    return [...queue];
  }
  return [...queue.filter((candidate) => candidate !== member), member];
}

export function moveToFront(queue: readonly Membership[], membershipId: string): Membership[] {
  const member = queue.find((candidate) => candidate.id === membershipId);
  if (member === undefined) {
    return [...queue];
  }
  return [member, ...queue.filter((candidate) => candidate !== member)];
}

/**
 * Changes that store the given order as positions 1..n. Only members whose position
 * changes are included, each with its current position as expected value, so the model
 * reports a conflict if someone else changed the order in the meantime.
 */
export function positionChanges(order: readonly Membership[]): HostPositionChange[] {
  return order.flatMap((membership, index) => {
    const newPosition = index + 1;
    return membership.host_position === newPosition
      ? []
      : [{ membershipId: membership.id, expectedPosition: membership.host_position, newPosition }];
  });
}
