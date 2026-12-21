// In-memory stand-in for the read functions of @model. The test file must mock @model first:
// jest.mock('@model', () => jest.requireActual<typeof import('../test-support/model-mock')>('../test-support/model-mock').modelMockFactory());
import * as model from '@model';
import type { Group, Membership, SessionWithLocation } from '@model';

export interface FakeData {
  user: { id: string; username: string };
  groups: Group[];
  memberships: Membership[];
  sessions: SessionWithLocation[];
  names: Record<string, string>;
  /** User IDs per session ID that cancelled personally. */
  optOuts?: Record<string, string[]>;
}

export const mockedModel = jest.mocked(model);

/** Serves the reads from data. Writes stay plain jest.fn() for each test to define. */
export function installFakeModel(data: FakeData): void {
  const activeIn = (groupId: string) =>
    data.memberships.filter((m) => m.group_id === groupId && m.is_active);

  mockedModel.getOwnProfile.mockImplementation(async () => ({ ...data.user }));
  mockedModel.getGroupsForUser.mockImplementation(async (userId) =>
    data.groups.filter((g) => activeIn(g.id).some((m) => m.user_id === userId)),
  );
  mockedModel.getMembersForGroupIncludingInactive.mockImplementation(async (groupId) =>
    data.memberships.filter((m) => m.group_id === groupId),
  );
  mockedModel.getActiveMemberProfilesForGroup.mockImplementation(async (groupId) =>
    activeIn(groupId)
      .filter((m) => data.names[m.user_id] !== undefined)
      .map((m) => ({ id: m.user_id, username: data.names[m.user_id] })),
  );
  mockedModel.getSessionsForGroup.mockImplementation(async (groupId) =>
    data.sessions.filter((s) => s.group_id === groupId),
  );
  mockedModel.getSessionParticipants.mockImplementation(async (sessionId) => {
    const found = data.sessions.find((s) => s.id === sessionId);
    const optedOut = data.optOuts?.[sessionId] ?? [];
    return found === undefined
      ? []
      : activeIn(found.group_id).filter((m) => !optedOut.includes(m.user_id));
  });
}

/** Model error as thrown by @model, without loading the real class. */
export function modelError(code: string, hint: string | null = null): Error {
  return Object.assign(new Error(`model error ${code}`), { name: 'ModelError', code, hint });
}
