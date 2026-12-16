import { ControllerFailure } from '../core/errors';
import {
  installFakeModel,
  mockedModel,
  modelError,
  type FakeData,
} from '../test-support/fake-model';
import { drachenrunde, group, membership, session } from '../test-support/fixtures';
import { toGroupContext } from './context';
import {
  buildGroupDetails,
  chooseSuccessor,
  createGroup,
  defaultSuccessor,
  leaveGroup,
  loadMyGroups,
  validateGroupName,
} from './groups';

jest.mock('@model', () =>
  jest
    .requireActual<typeof import('../test-support/model-mock')>('../test-support/model-mock')
    .modelMockFactory(),
);

const NAMES: Record<string, string> = {
  'u-alex': 'Alex',
  'u-bea': 'Bea',
  'u-cem': 'Cem',
  'u-dana': 'Dana',
};

function world(userId = 'u-alex'): FakeData {
  const { group: g1, memberships } = drachenrunde();
  return {
    user: { id: userId, username: NAMES[userId] },
    groups: [g1],
    memberships,
    sessions: [],
    names: { ...NAMES },
  };
}

function failureOf(run: () => unknown): unknown {
  try {
    run();
  } catch (cause) {
    return cause instanceof ControllerFailure ? cause.error : cause;
  }
  return undefined;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.useFakeTimers({
    now: new Date('2026-12-16T12:00:00Z'),
    doNotFake: ['nextTick', 'setImmediate'],
  });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('validateGroupName', () => {
  it('trims the name', () => {
    expect(validateGroupName('  Drachenrunde ')).toBe('Drachenrunde');
  });

  it.each([[''], ['   '], ['x'.repeat(51)]])('rejects %p', (name) => {
    expect(failureOf(() => validateGroupName(name))).toEqual({
      code: 'invalid-input',
      field: 'name',
    });
  });
});

describe('successor of a leaving admin', () => {
  const { memberships } = drachenrunde();

  it('defaults to the earliest current membership', () => {
    expect(defaultSuccessor(memberships, 'm-alex')?.id).toBe('m-bea');
  });

  it('breaks ties by the smaller user ID', () => {
    const tie = [
      membership({ id: 'leaving', user_id: 'u-0' }),
      membership({ id: 'z', user_id: 'u-z', joined_at: '2026-11-05T00:00:00Z' }),
      membership({ id: 'b', user_id: 'u-b', joined_at: '2026-11-05T00:00:00Z' }),
    ];
    expect(defaultSuccessor(tie, 'leaving')?.id).toBe('b');
  });

  it('ignores former members and returns null for the last member', () => {
    const alone = memberships.map((m) => (m.id === 'm-alex' ? m : { ...m, is_active: false }));
    expect(defaultSuccessor(alone, 'm-alex')).toBeNull();
  });

  it('accepts another active member as chosen successor', () => {
    const context = toGroupContext(drachenrunde(), { id: 'u-alex', username: 'Alex' });
    expect(chooseSuccessor(context, 'u-dana')?.id).toBe('m-dana');
    expect(failureOf(() => chooseSuccessor(context, 'u-alex'))).toEqual({
      code: 'invalid-input',
      field: 'successorUserId',
    });
    expect(failureOf(() => chooseSuccessor(context, 'u-stranger'))).toEqual({
      code: 'invalid-input',
      field: 'successorUserId',
    });
  });
});

describe('buildGroupDetails', () => {
  it('lists the admin first and names the successor', () => {
    const data = drachenrunde();
    data.group = group({ admin_membership_id: 'm-cem' });
    const details = buildGroupDetails(toGroupContext(data, { id: 'u-bea', username: 'Bea' }));

    expect(details.members.map((m) => [m.username, m.role])).toEqual([
      ['Cem', 'admin'],
      ['Alex', 'member'],
      ['Bea', 'member'],
      ['Dana', 'member'],
    ]);
    expect(details.successorIfAdminLeaves?.username).toBe('Alex');
    expect(details.myRole).toBe('member');
    expect(details.canEdit).toBe(false);
  });
});

describe('createGroup', () => {
  it('creates the group with the trimmed name', async () => {
    installFakeModel(world());
    mockedModel.createGroup.mockResolvedValue(group({ id: 'new', name: 'Neue Runde' }));

    await expect(createGroup(' Neue Runde ')).resolves.toEqual({
      ok: true,
      data: { id: 'new', name: 'Neue Runde', myRole: 'admin', memberCount: 1, nextSession: null },
    });
    expect(mockedModel.createGroup).toHaveBeenCalledWith('Neue Runde');
  });

  it('does not call the model with an invalid name', async () => {
    installFakeModel(world());

    await expect(createGroup('  ')).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-input', field: 'name' },
    });
    expect(mockedModel.createGroup).not.toHaveBeenCalled();
  });
});

describe('leaveGroup', () => {
  it('lets a member leave without successor', async () => {
    installFakeModel(world('u-bea'));
    mockedModel.leaveGroup.mockResolvedValue({
      groupDeleted: false,
      membership: membership({ id: 'm-bea', user_id: 'u-bea' }),
    });

    await expect(leaveGroup('g1')).resolves.toEqual({
      ok: true,
      data: { newAdmin: null, sessionsWithoutHost: [] },
    });
    expect(mockedModel.leaveGroup).toHaveBeenCalledWith({
      groupId: 'g1',
      expectedJoinedAt: '2026-11-02T10:00:00Z',
      expectedAdminMembershipId: 'm-alex',
      successorMembershipId: null,
    });
  });

  it('hands the admin role to the default successor', async () => {
    installFakeModel(world());
    mockedModel.leaveGroup.mockResolvedValue({
      groupDeleted: false,
      membership: membership({ id: 'm-alex', user_id: 'u-alex' }),
    });

    const result = await leaveGroup('g1');

    expect(mockedModel.leaveGroup).toHaveBeenCalledWith(
      expect.objectContaining({ successorMembershipId: 'm-bea' }),
    );
    expect(result.ok && result.data.newAdmin).toMatchObject({
      userId: 'u-bea',
      username: 'Bea',
      role: 'admin',
    });
  });

  it('hands the admin role to the chosen person', async () => {
    installFakeModel(world());
    mockedModel.leaveGroup.mockResolvedValue({
      groupDeleted: false,
      membership: membership({ id: 'm-alex', user_id: 'u-alex' }),
    });

    await leaveGroup('g1', { successorUserId: 'u-dana' });

    expect(mockedModel.leaveGroup).toHaveBeenCalledWith(
      expect.objectContaining({ successorMembershipId: 'm-dana' }),
    );
  });

  it('rejects a successor chosen by a member who is not admin', async () => {
    installFakeModel(world('u-bea'));

    await expect(leaveGroup('g1', { successorUserId: 'u-cem' })).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-input', field: 'successorUserId' },
    });
    expect(mockedModel.leaveGroup).not.toHaveBeenCalled();
  });

  it('returns upcoming sessions the leaving member was going to host, without host', async () => {
    const data = world('u-cem');
    data.sessions = [
      session({
        id: 'past',
        starts_at: '2026-12-01T18:00:00Z',
        planned_host_membership_id: 'm-cem',
      }),
      session({
        id: 'next',
        starts_at: '2026-12-20T18:00:00Z',
        planned_host_membership_id: 'm-cem',
      }),
      session({
        id: 'substitute',
        starts_at: '2026-12-22T18:00:00Z',
        planned_host_membership_id: 'm-bea',
        actual_host_membership_id: 'm-cem',
      }),
      session({
        id: 'other',
        starts_at: '2026-12-24T18:00:00Z',
        planned_host_membership_id: 'm-bea',
      }),
    ];
    installFakeModel(data);
    mockedModel.leaveGroup.mockResolvedValue({
      groupDeleted: false,
      membership: membership({ id: 'm-cem', user_id: 'u-cem' }),
    });

    const result = await leaveGroup('g1');

    expect(result.ok && result.data.sessionsWithoutHost.map((s) => [s.id, s.host])).toEqual([
      ['next', null],
      ['substitute', null],
    ]);
  });

  it('reports a deleted group when the last member leaves', async () => {
    const data = world();
    data.memberships = data.memberships.filter((m) => m.id === 'm-alex');
    installFakeModel(data);
    mockedModel.leaveGroup.mockResolvedValue({ groupDeleted: true, membership: null });

    await expect(leaveGroup('g1')).resolves.toEqual({
      ok: true,
      data: { newAdmin: null, sessionsWithoutHost: [] },
    });
    expect(mockedModel.leaveGroup).toHaveBeenCalledWith(
      expect.objectContaining({ successorMembershipId: null }),
    );
  });

  it('reports stale data as conflict', async () => {
    installFakeModel(world('u-bea'));
    mockedModel.leaveGroup.mockRejectedValue(modelError('PT409'));

    await expect(leaveGroup('g1')).resolves.toEqual({ ok: false, error: { code: 'conflict' } });
  });
});

describe('loadMyGroups', () => {
  it('lists the groups alphabetically with role, members and next session', async () => {
    const data = world('u-bea');
    data.groups.push(group({ id: 'g2', name: 'Aschenbund', admin_membership_id: 'm2-bea' }));
    data.memberships.push(membership({ id: 'm2-bea', user_id: 'u-bea', group_id: 'g2' }));
    data.sessions = [
      session({ id: 'past', starts_at: '2026-12-10T18:00:00Z' }),
      session({ id: 'cancelled', starts_at: '2026-12-18T18:00:00Z', status: 'cancelled' }),
      session({ id: 'later', starts_at: '2026-12-27T18:00:00Z' }),
      session({ id: 'next', starts_at: '2026-12-20T18:00:00Z' }),
    ];
    installFakeModel(data);

    const groups = await loadMyGroups();

    expect(groups.map((g) => [g.name, g.myRole, g.memberCount, g.nextSession?.id ?? null])).toEqual(
      [
        ['Aschenbund', 'admin', 1, null],
        ['Drachenrunde', 'member', 4, 'next'],
      ],
    );
  });
});
