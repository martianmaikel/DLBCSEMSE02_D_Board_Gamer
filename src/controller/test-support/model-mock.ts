// Replacement for @model in tests, so the Supabase client is never loaded.
// Must not import @model itself (it is used inside jest.mock).
export function modelMockFactory() {
  const fn = () => jest.fn();
  return {
    getOwnProfile: fn(),
    getGroupsForUser: fn(),
    getMembersForGroupIncludingInactive: fn(),
    getActiveMemberProfilesForGroup: fn(),
    getSessionsForGroup: fn(),
    getSessionParticipants: fn(),
    createGroup: fn(),
    leaveGroup: fn(),
    admitGroupMember: fn(),
    setHostingWillingness: fn(),
    saveHostPositions: fn(),
    createSession: fn(),
    cancelSession: fn(),
    designateActualHost: fn(),
  };
}
