/// <reference types="jest" />

import { getGroupsForUser, type Group } from './groups';
import { ModelError } from './model-error';

const mockEq = jest.fn();
const mockSelect = jest.fn(() => ({ eq: mockEq }));
const mockFrom = jest.fn(() => ({ select: mockSelect }));

jest.mock('./supabase', () => ({
  supabase: {
    from: () => mockFrom(),
  },
}));

describe('getGroupsForUser', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockEq.mockReset();

    // The first filter returns a query that accepts the second filter.
    mockEq.mockReturnValueOnce({ eq: mockEq });
  });

  it('returns groups through active memberships for the requested user', async () => {
    const expectedGroups: Group[] = [
      {
        id: 'group-a',
        name: 'Gruppe A',
        admin_membership_id: 'membership-a',
      },
      {
        id: 'group-b',
        name: 'Gruppe B',
        admin_membership_id: 'membership-b',
      },
    ];

    mockEq.mockResolvedValueOnce({
      data: expectedGroups.map((group) => ({ group })),
      error: null,
    });

    await expect(getGroupsForUser('user-1')).resolves.toEqual(expectedGroups);

    expect(mockEq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(mockEq).toHaveBeenCalledWith('is_active', true);
  });

  it('returns an empty list when the user has no visible active memberships', async () => {
    mockEq.mockResolvedValueOnce({
      data: [],
      error: null,
    });

    await expect(getGroupsForUser('user-1')).resolves.toEqual([]);
  });

  it('throws the database error when the request fails', async () => {
    const error = new Error('Database unavailable');

    mockEq.mockResolvedValueOnce({
      data: null,
      error,
    });

    await expect(getGroupsForUser('user-1')).rejects.toMatchObject({
      code: 'request_failed',
      message: error.message,
      cause: error,
    });
  });

  it.each([undefined, { data: null, error: null, status: 200 }, { data: {}, error: null }])(
    'rejects unexpected list response %j',
    async (response) => {
      mockEq.mockResolvedValueOnce(response);

      const request = getGroupsForUser('user-1');
      await expect(request).rejects.toBeInstanceOf(ModelError);
      await expect(request).rejects.toMatchObject({
        code: 'unexpected_response',
        status: response && 'status' in response ? response.status : undefined,
      });
    },
  );

  it('uses the fallback code when PostgREST supplies an empty code', async () => {
    const error = { code: '', message: 'TypeError: fetch failed', details: 'Network error' };
    mockEq.mockResolvedValueOnce({ data: null, error, status: 0 });

    await expect(getGroupsForUser('user-1')).rejects.toMatchObject({
      code: 'request_failed',
      message: error.message,
      details: error.details,
      status: 0,
      cause: error,
    });
  });

  it('preserves a PostgREST code, hint and the original diagnostic object', async () => {
    const error = {
      code: 'PGRST200',
      message: 'Relationship not found',
      hint: 'Check the referenced relationship',
      details: 'PostgREST could not resolve the join',
    };
    mockEq.mockResolvedValueOnce({ data: null, error, status: 400 });

    const request = getGroupsForUser('user-1');
    await expect(request).rejects.toMatchObject({ ...error, status: 400 });
    await expect(request).rejects.toHaveProperty('cause', error);
  });
});
