import { drachenrunde, membership } from '../test-support/fixtures';
import { hostQueue, moveToEnd, moveToFront, positionChanges } from './queue';

const ids = (list: readonly { id: string }[]) => list.map((entry) => entry.id);

describe('hostQueue', () => {
  it('contains only active members willing to host, by position', () => {
    const { memberships } = drachenrunde();
    expect(ids(hostQueue(memberships))).toEqual(['m-alex', 'm-bea', 'm-cem']);
  });

  it('leaves out former members', () => {
    const memberships = drachenrunde().memberships.map((m) =>
      m.id === 'm-bea' ? { ...m, is_active: false, host_position: null } : m,
    );
    expect(ids(hostQueue(memberships))).toEqual(['m-alex', 'm-cem']);
  });

  it('puts members without position at the end, oldest first', () => {
    const queue = hostQueue([
      membership({
        id: 'new2',
        user_id: 'u2',
        willing_to_host: true,
        joined_at: '2026-12-02T00:00:00Z',
      }),
      membership({ id: 'p2', user_id: 'u3', willing_to_host: true, host_position: 7 }),
      membership({
        id: 'new1',
        user_id: 'u1',
        willing_to_host: true,
        joined_at: '2026-12-01T00:00:00Z',
      }),
      membership({ id: 'p1', user_id: 'u4', willing_to_host: true, host_position: 2 }),
    ]);
    expect(ids(queue)).toEqual(['p1', 'p2', 'new1', 'new2']);
  });
});

describe('positionChanges', () => {
  it('stores the order as 1..n and includes only changed members', () => {
    const queue = hostQueue(drachenrunde().memberships);

    expect(positionChanges(moveToEnd(queue, 'm-alex'))).toEqual([
      { membershipId: 'm-bea', expectedPosition: 2, newPosition: 1 },
      { membershipId: 'm-cem', expectedPosition: 3, newPosition: 2 },
      { membershipId: 'm-alex', expectedPosition: 1, newPosition: 3 },
    ]);
  });

  it('closes gaps and numbers members without position', () => {
    const queue = hostQueue([
      membership({ id: 'a', user_id: 'u1', willing_to_host: true, host_position: 1 }),
      membership({ id: 'b', user_id: 'u2', willing_to_host: true, host_position: 5 }),
      membership({ id: 'c', user_id: 'u3', willing_to_host: true }),
    ]);

    expect(positionChanges(queue)).toEqual([
      { membershipId: 'b', expectedPosition: 5, newPosition: 2 },
      { membershipId: 'c', expectedPosition: null, newPosition: 3 },
    ]);
  });

  it('is empty if nothing changes', () => {
    expect(positionChanges(hostQueue(drachenrunde().memberships))).toEqual([]);
  });
});

describe('queue example from the interface document', () => {
  // Start: Alex, Bea, Cem. Session 1 for Alex, session 2 for Bea, session 2 cancelled.
  const apply = (queue: ReturnType<typeof hostQueue>) =>
    queue.map((m, index) => ({ ...m, host_position: index + 1 }));

  it('rotates on booking and returns the host to the front on cancellation', () => {
    let queue = hostQueue(drachenrunde().memberships);

    queue = apply(moveToEnd(queue, 'm-alex'));
    expect(ids(queue)).toEqual(['m-bea', 'm-cem', 'm-alex']);

    queue = apply(moveToEnd(queue, queue[0].id));
    expect(ids(queue)).toEqual(['m-cem', 'm-alex', 'm-bea']);

    queue = apply(moveToFront(queue, 'm-bea'));
    expect(ids(queue)).toEqual(['m-bea', 'm-cem', 'm-alex']);
  });

  it('ignores unknown members', () => {
    const queue = hostQueue(drachenrunde().memberships);
    expect(ids(moveToEnd(queue, 'm-dana'))).toEqual(ids(queue));
    expect(ids(moveToFront(queue, 'm-dana'))).toEqual(ids(queue));
  });
});
