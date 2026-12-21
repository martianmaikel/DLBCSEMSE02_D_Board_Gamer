// Test data in the shape of the model rows. Only for *.test.ts files.
import type { Group, Membership, SessionWithLocation } from '@model';

import type { SignedInUser } from '../core/current-user';
import type { GroupData } from '../groups/context';

export function membership(
  overrides: Partial<Membership> & Pick<Membership, 'id' | 'user_id'>,
): Membership {
  return {
    group_id: 'g1',
    host_position: null,
    is_active: true,
    joined_at: '2026-11-01T10:00:00Z',
    willing_to_host: false,
    ...overrides,
  };
}

export function group(overrides: Partial<Group> = {}): Group {
  return { id: 'g1', name: 'Drachenrunde', admin_membership_id: 'm-alex', ...overrides };
}

export function session(
  overrides: Partial<SessionWithLocation> & Pick<SessionWithLocation, 'id'>,
): SessionWithLocation {
  const groupId = overrides.group_id ?? 'g1';
  return {
    group_id: groupId,
    location_id: 'loc1',
    starts_at: '2026-12-20T18:00:00Z',
    duration_minutes: 240,
    planned_host_membership_id: 'm-alex',
    actual_host_membership_id: null,
    status: 'scheduled',
    location: { id: 'loc1', group_id: groupId, address: 'Hauptstraße 1' },
    ...overrides,
  };
}

/** Group g1 "Drachenrunde": Alex (admin), Bea and Cem willing to host, Dana not willing. */
export function drachenrunde(): GroupData {
  return {
    group: group(),
    memberships: [
      membership({
        id: 'm-alex',
        user_id: 'u-alex',
        willing_to_host: true,
        host_position: 1,
        joined_at: '2026-11-01T10:00:00Z',
      }),
      membership({
        id: 'm-bea',
        user_id: 'u-bea',
        willing_to_host: true,
        host_position: 2,
        joined_at: '2026-11-02T10:00:00Z',
      }),
      membership({
        id: 'm-cem',
        user_id: 'u-cem',
        willing_to_host: true,
        host_position: 3,
        joined_at: '2026-11-03T10:00:00Z',
      }),
      membership({ id: 'm-dana', user_id: 'u-dana', joined_at: '2026-11-04T10:00:00Z' }),
    ],
    names: new Map([
      ['u-alex', 'Alex'],
      ['u-bea', 'Bea'],
      ['u-cem', 'Cem'],
      ['u-dana', 'Dana'],
    ]),
  };
}

export const alex: SignedInUser = { id: 'u-alex', username: 'Alex' };
export const bea: SignedInUser = { id: 'u-bea', username: 'Bea' };
