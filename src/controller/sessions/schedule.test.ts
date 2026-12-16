import { installFakeModel, type FakeData } from '../test-support/fake-model';
import { alex, drachenrunde, group, membership, session } from '../test-support/fixtures';
import { loadSchedule, summarizeSession } from './schedule';

jest.mock('@model', () =>
  jest
    .requireActual<typeof import('../test-support/model-mock')>('../test-support/model-mock')
    .modelMockFactory(),
);

// Alex is in g1 (Drachenrunde) and g2 (Schattenzirkel). Both groups meet on 20.12. evening.
function world(optOuts: Record<string, string[]> = {}): FakeData {
  const { memberships } = drachenrunde();
  return {
    user: { id: 'u-alex', username: 'Alex' },
    groups: [group(), group({ id: 'g2', name: 'Schattenzirkel', admin_membership_id: 'm2-bea' })],
    memberships: [
      ...memberships,
      membership({ id: 'm2-alex', user_id: 'u-alex', group_id: 'g2' }),
      membership({
        id: 'm2-bea',
        user_id: 'u-bea',
        group_id: 'g2',
        willing_to_host: true,
        host_position: 1,
      }),
    ],
    sessions: [
      session({ id: 's1', starts_at: '2026-12-20T18:00:00Z' }),
      session({
        id: 's2',
        group_id: 'g2',
        starts_at: '2026-12-20T20:00:00Z',
        planned_host_membership_id: 'm2-bea',
      }),
    ],
    names: { 'u-alex': 'Alex', 'u-bea': 'Bea', 'u-cem': 'Cem', 'u-dana': 'Dana' },
    optOuts,
  };
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe('summarizeSession', () => {
  it('builds the summary with hosts, participation and warnings', async () => {
    installFakeModel(world());

    const summary = await summarizeSession(await loadSchedule(alex), 's1');

    expect(summary).toEqual({
      id: 's1',
      groupId: 'g1',
      groupName: 'Drachenrunde',
      startsAt: new Date('2026-12-20T18:00:00Z'),
      endsAt: new Date('2026-12-20T22:00:00Z'),
      location: { id: 'loc1', label: 'Hauptstraße 1', address: 'Hauptstraße 1' },
      plannedHost: { userId: 'u-alex', username: 'Alex' },
      host: { userId: 'u-alex', username: 'Alex' },
      status: 'planned',
      cancelReason: null,
      myParticipation: 'attending',
      participantCount: 4,
      lateReportCount: 0,
      warnings: [
        {
          kind: 'overlap',
          other: {
            sessionId: 's2',
            groupId: 'g2',
            groupName: 'Schattenzirkel',
            startsAt: new Date('2026-12-20T20:00:00Z'),
            endsAt: new Date('2026-12-21T00:00:00Z'),
          },
        },
      ],
    });
  });

  it('drops the warning if the user cancelled one of the sessions personally', async () => {
    installFakeModel(world({ s2: ['u-alex'] }));
    const schedule = await loadSchedule(alex);

    expect((await summarizeSession(schedule, 's1')).warnings).toEqual([]);
    const s2 = await summarizeSession(schedule, 's2');
    expect(s2.myParticipation).toBe('opted-out');
    expect(s2.participantCount).toBe(1);
    expect(s2.warnings).toEqual([]);
  });

  it('keeps the warning if somebody else cancelled personally', async () => {
    installFakeModel(world({ s2: ['u-bea'] }));

    expect((await summarizeSession(await loadSchedule(alex), 's1')).warnings).toHaveLength(1);
  });

  it('shows the substitute as host and no host once that person has left', async () => {
    const data = world();
    data.sessions[0] = session({ id: 's1', actual_host_membership_id: 'm-bea' });
    installFakeModel(data);

    const withSubstitute = await summarizeSession(await loadSchedule(alex), 's1');
    expect(withSubstitute.plannedHost).toEqual({ userId: 'u-alex', username: 'Alex' });
    expect(withSubstitute.host).toEqual({ userId: 'u-bea', username: 'Bea' });

    data.memberships = data.memberships.map((m) =>
      m.id === 'm-bea' ? { ...m, is_active: false, host_position: null } : m,
    );
    delete data.names['u-bea'];
    expect((await summarizeSession(await loadSchedule(alex), 's1')).host).toBeNull();
  });

  it('uses the default duration for old sessions without one', async () => {
    const data = world();
    data.sessions[0] = session({ id: 's1', duration_minutes: null });
    installFakeModel(data);

    const summary = await summarizeSession(await loadSchedule(alex), 's1');
    expect(summary.endsAt).toEqual(new Date('2026-12-20T22:00:00Z'));
  });

  it('never warns about cancelled sessions', async () => {
    const data = world();
    data.sessions[1] = { ...data.sessions[1], status: 'cancelled' };
    installFakeModel(data);

    expect((await summarizeSession(await loadSchedule(alex), 's1')).warnings).toEqual([]);
  });
});
