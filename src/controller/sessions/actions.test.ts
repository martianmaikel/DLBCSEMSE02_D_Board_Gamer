import { ControllerFailure } from '../core/errors';
import {
  installFakeModel,
  mockedModel,
  modelError,
  type FakeData,
} from '../test-support/fake-model';
import { drachenrunde, group, membership, session } from '../test-support/fixtures';
import {
  cancelSession,
  createSession,
  planBooking,
  planCancellation,
  setSubstituteHost,
  validateDraft,
  type SessionDraft,
} from './actions';

jest.mock('@model', () =>
  jest
    .requireActual<typeof import('../test-support/model-mock')>('../test-support/model-mock')
    .modelMockFactory(),
);

const NOW = new Date('2026-12-16T12:00:00Z');

function failureOf(run: () => unknown): unknown {
  try {
    run();
  } catch (cause) {
    return cause instanceof ControllerFailure ? cause.error : cause;
  }
  return undefined;
}

function world(overrides: Partial<FakeData> = {}): FakeData {
  const { group: g1, memberships } = drachenrunde();
  return {
    user: { id: 'u-alex', username: 'Alex' },
    groups: [g1],
    memberships,
    sessions: [
      session({ id: 's1', starts_at: '2026-12-20T18:00:00Z', planned_host_membership_id: 'm-cem' }),
    ],
    names: { 'u-alex': 'Alex', 'u-bea': 'Bea', 'u-cem': 'Cem', 'u-dana': 'Dana' },
    ...overrides,
  };
}

const draft: SessionDraft = {
  groupId: 'g1',
  startsAt: new Date('2026-12-27T18:00:00Z'),
  durationMinutes: 240,
  locationId: 'loc1',
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('validateDraft', () => {
  it('converts a valid draft', () => {
    expect(validateDraft(draft)).toEqual({
      startsAt: '2026-12-27T18:00:00.000Z',
      durationMinutes: 240,
      location: { kind: 'existing', locationId: 'loc1' },
    });
  });

  it('accepts a new address instead of a location', () => {
    expect(
      validateDraft({ ...draft, locationId: undefined, newLocationAddress: '  Gartenweg 5 ' })
        .location,
    ).toEqual({ kind: 'new', address: 'Gartenweg 5' });
  });

  it.each([
    [{ startsAt: new Date('nonsense') }, 'startsAt'],
    [{ durationMinutes: 29 }, 'durationMinutes'],
    [{ durationMinutes: 1441 }, 'durationMinutes'],
    [{ durationMinutes: 90.5 }, 'durationMinutes'],
    [{ locationId: undefined }, 'locationId'],
    [{ newLocationAddress: 'Gartenweg 5' }, 'locationId'],
    [{ locationId: undefined, newLocationAddress: ' a ' }, 'newLocationAddress'],
  ])('rejects %p in field %s', (change, field) => {
    expect(failureOf(() => validateDraft({ ...draft, ...change }))).toEqual({
      code: 'invalid-input',
      field,
    });
  });
});

describe('planBooking', () => {
  const { memberships } = drachenrunde();

  it('takes the front of the queue and moves it to the end', () => {
    const { host, changes } = planBooking(memberships, undefined);
    expect(host.id).toBe('m-alex');
    expect(changes.map((c) => [c.membershipId, c.newPosition])).toEqual([
      ['m-bea', 1],
      ['m-cem', 2],
      ['m-alex', 3],
    ]);
  });

  it('moves a chosen host to the end, the others keep their order', () => {
    const { host, changes } = planBooking(memberships, 'u-bea');
    expect(host.id).toBe('m-bea');
    expect(changes.map((c) => [c.membershipId, c.newPosition])).toEqual([
      ['m-cem', 2],
      ['m-bea', 3],
    ]);
  });

  it('rejects a host who is not willing or nobody willing at all', () => {
    expect(() => planBooking(memberships, 'u-dana')).toThrow('plannedHostUserId');
    expect(() => planBooking([membership({ id: 'x', user_id: 'u' })], undefined)).toThrow(
      'plannedHostUserId',
    );
  });
});

describe('planCancellation', () => {
  const { memberships } = drachenrunde();

  it('moves the planned host back to the front', () => {
    const changes = planCancellation(memberships, { planned_host_membership_id: 'm-cem' });
    expect(changes.map((c) => [c.membershipId, c.newPosition])).toEqual([
      ['m-cem', 1],
      ['m-alex', 2],
      ['m-bea', 3],
    ]);
  });

  it('changes nothing if the planned host left or is not willing anymore', () => {
    const left = memberships.map((m) =>
      m.id === 'm-cem' ? { ...m, is_active: false, host_position: null } : m,
    );
    expect(planCancellation(left, { planned_host_membership_id: 'm-cem' })).toEqual([]);
  });
});

describe('createSession', () => {
  it('saves the session together with the rotation changes', async () => {
    const data = world();
    installFakeModel(data);
    mockedModel.createSession.mockImplementation(async (input) => {
      const created = session({
        id: 's2',
        starts_at: input.startsAt,
        planned_host_membership_id: input.plannedHostMembershipId,
      });
      data.sessions.push(created);
      return created;
    });

    const result = await createSession(draft);

    expect(mockedModel.createSession).toHaveBeenCalledWith({
      groupId: 'g1',
      plannedHostMembershipId: 'm-alex',
      startsAt: '2026-12-27T18:00:00.000Z',
      durationMinutes: 240,
      location: { kind: 'existing', locationId: 'loc1' },
      positionChanges: [
        { membershipId: 'm-bea', expectedPosition: 2, newPosition: 1 },
        { membershipId: 'm-cem', expectedPosition: 3, newPosition: 2 },
        { membershipId: 'm-alex', expectedPosition: 1, newPosition: 3 },
      ],
    });
    expect(result).toEqual({
      ok: true,
      data: expect.objectContaining({
        session: expect.objectContaining({
          id: 's2',
          status: 'planned',
          plannedHost: { userId: 'u-alex', username: 'Alex' },
        }),
        warnings: [],
      }),
    });
  });

  it('returns overlap warnings of the new session but still saves it', async () => {
    const data = world({
      groups: [group(), group({ id: 'g2', name: 'Schattenzirkel', admin_membership_id: 'm2-bea' })],
    });
    data.memberships.push(
      membership({ id: 'm2-alex', user_id: 'u-alex', group_id: 'g2' }),
      membership({ id: 'm2-bea', user_id: 'u-bea', group_id: 'g2' }),
    );
    data.sessions.push(
      session({
        id: 'other',
        group_id: 'g2',
        starts_at: '2026-12-27T20:00:00Z',
        planned_host_membership_id: 'm2-bea',
      }),
    );
    installFakeModel(data);
    mockedModel.createSession.mockImplementation(async (input) => {
      const created = session({ id: 's2', starts_at: input.startsAt });
      data.sessions.push(created);
      return created;
    });

    const result = await createSession(draft);

    expect(
      result.ok && result.data.warnings.map((w) => [w.kind, w.other.sessionId, w.other.groupName]),
    ).toEqual([['overlap', 'other', 'Schattenzirkel']]);
  });

  it('refuses members who do not lead the group without calling the model', async () => {
    installFakeModel(world({ user: { id: 'u-bea', username: 'Bea' } }));

    await expect(createSession(draft)).resolves.toEqual({
      ok: false,
      error: { code: 'not-group-admin' },
    });
    expect(mockedModel.createSession).not.toHaveBeenCalled();
  });

  it('reports a concurrent change of the queue as conflict', async () => {
    installFakeModel(world());
    mockedModel.createSession.mockRejectedValue(modelError('PT409'));

    await expect(createSession(draft)).resolves.toEqual({ ok: false, error: { code: 'conflict' } });
  });

  it('reports a group the user is not in as forbidden', async () => {
    installFakeModel(world());

    await expect(createSession({ ...draft, groupId: 'unknown' })).resolves.toEqual({
      ok: false,
      error: { code: 'forbidden' },
    });
  });
});

describe('cancelSession', () => {
  it('cancels and puts the planned host back to the front', async () => {
    installFakeModel(world());
    mockedModel.cancelSession.mockResolvedValue(session({ id: 's1', status: 'cancelled' }));

    const result = await cancelSession('s1');

    expect(result.ok).toBe(true);
    const [expected, changes] = mockedModel.cancelSession.mock.calls[0];
    expect(expected.id).toBe('s1');
    expect(changes?.map((c) => [c.membershipId, c.newPosition])).toEqual([
      ['m-cem', 1],
      ['m-alex', 2],
      ['m-bea', 3],
    ]);
  });

  it('does not cancel sessions that have started', async () => {
    installFakeModel(
      world({ sessions: [session({ id: 's1', starts_at: '2026-12-16T11:00:00Z' })] }),
    );

    await expect(cancelSession('s1')).resolves.toEqual({
      ok: false,
      error: { code: 'window-closed' },
    });
  });

  it('reports cancelled and unknown sessions', async () => {
    installFakeModel(world({ sessions: [session({ id: 's1', status: 'cancelled' })] }));

    await expect(cancelSession('s1')).resolves.toEqual({
      ok: false,
      error: { code: 'session-cancelled' },
    });
    await expect(cancelSession('nope')).resolves.toEqual({
      ok: false,
      error: { code: 'not-found' },
    });
  });
});

describe('setSubstituteHost', () => {
  it('designates any active member, also without willingness, and keeps the queue', async () => {
    installFakeModel(world());
    mockedModel.designateActualHost.mockResolvedValue(session({ id: 's1' }));

    await expect(setSubstituteHost('s1', 'u-dana')).resolves.toMatchObject({ ok: true });
    expect(mockedModel.designateActualHost).toHaveBeenCalledWith(
      expect.objectContaining({ id: 's1' }),
      'm-dana',
    );
    expect(mockedModel.saveHostPositions).not.toHaveBeenCalled();
  });

  it('rejects people who are not active members', async () => {
    installFakeModel(world());

    await expect(setSubstituteHost('s1', 'u-stranger')).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-input', field: 'userId' },
    });
  });

  it('is not possible after confirmation', async () => {
    installFakeModel(world({ sessions: [session({ id: 's1', status: 'completed' })] }));

    await expect(setSubstituteHost('s1', 'u-bea')).resolves.toEqual({
      ok: false,
      error: { code: 'window-closed' },
    });
  });
});
