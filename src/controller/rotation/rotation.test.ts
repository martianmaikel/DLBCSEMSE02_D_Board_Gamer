import {
  installFakeModel,
  mockedModel,
  modelError,
  type FakeData,
} from '../test-support/fake-model';
import { drachenrunde } from '../test-support/fixtures';
import { reorderHosts, setHostingWillingness } from './rotation';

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
  const { group, memberships } = drachenrunde();
  return {
    user: { id: userId, username: NAMES[userId] },
    groups: [group],
    memberships,
    sessions: [],
    names: { ...NAMES },
  };
}

const names = (members: readonly { username: string | null }[]) => members.map((m) => m.username);

beforeEach(() => {
  jest.resetAllMocks();
});

describe('setHostingWillingness', () => {
  it('switches the own willingness on and shows the member at the end of the queue', async () => {
    const data = world('u-dana');
    installFakeModel(data);
    mockedModel.setHostingWillingness.mockImplementation(async (input) => {
      const dana = data.memberships.find((m) => m.id === 'm-dana')!;
      dana.willing_to_host = input.newWillingness;
      return dana;
    });

    const result = await setHostingWillingness('g1', true);

    expect(mockedModel.setHostingWillingness).toHaveBeenCalledWith({
      groupId: 'g1',
      newWillingness: true,
      expectedWillingness: false,
    });
    expect(result.ok && names(result.data.order)).toEqual(['Alex', 'Bea', 'Cem', 'Dana']);
    expect(result.ok && result.data.notWilling).toEqual([]);
    expect(result.ok && result.data.canEdit).toBe(false);
  });

  it('does nothing if the willingness is already set', async () => {
    installFakeModel(world('u-bea'));

    const result = await setHostingWillingness('g1', true);

    expect(mockedModel.setHostingWillingness).not.toHaveBeenCalled();
    expect(result.ok && result.data.nextHost?.username).toBe('Alex');
  });

  it('reports a concurrent change as conflict', async () => {
    installFakeModel(world('u-bea'));
    mockedModel.setHostingWillingness.mockRejectedValue(modelError('PT409'));

    await expect(setHostingWillingness('g1', false)).resolves.toEqual({
      ok: false,
      error: { code: 'conflict' },
    });
  });
});

describe('reorderHosts', () => {
  it('saves only the changed positions', async () => {
    installFakeModel(world());
    mockedModel.saveHostPositions.mockResolvedValue([]);

    await reorderHosts('g1', ['u-alex', 'u-cem', 'u-bea']);

    expect(mockedModel.saveHostPositions).toHaveBeenCalledWith('g1', [
      { membershipId: 'm-cem', expectedPosition: 3, newPosition: 2 },
      { membershipId: 'm-bea', expectedPosition: 2, newPosition: 3 },
    ]);
  });

  it('skips the model if the order stays the same', async () => {
    installFakeModel(world());

    const result = await reorderHosts('g1', ['u-alex', 'u-bea', 'u-cem']);

    expect(result.ok).toBe(true);
    expect(mockedModel.saveHostPositions).not.toHaveBeenCalled();
  });

  it.each([
    [['u-alex', 'u-bea']],
    [['u-alex', 'u-bea', 'u-bea']],
    [['u-alex', 'u-bea', 'u-dana']],
    [['u-alex', 'u-bea', 'u-cem', 'u-dana']],
  ])('rejects the incomplete or wrong list %p', async (userIds) => {
    installFakeModel(world());

    await expect(reorderHosts('g1', userIds)).resolves.toEqual({
      ok: false,
      error: { code: 'invalid-input', field: 'userIds' },
    });
  });

  it('is only allowed for the group admin', async () => {
    installFakeModel(world('u-bea'));

    await expect(reorderHosts('g1', ['u-alex', 'u-cem', 'u-bea'])).resolves.toEqual({
      ok: false,
      error: { code: 'not-group-admin' },
    });
  });
});
