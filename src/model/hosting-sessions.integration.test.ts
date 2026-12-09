import { randomUUID } from 'node:crypto';

import type { Json } from './database.types';
import {
  cancelSession,
  confirmSession,
  createSession,
  designateActualHost,
  getActiveMembersForGroup,
  getSessionsForGroup,
  leaveGroup,
  saveHostPositions,
  setHostingWillingness,
  signIn,
  updateSession,
  type CreateSessionInput,
} from './index';

import { createUs2Fixtures, type TestAccount } from './test-support/us2-fixtures';

import { supabase } from './supabase';

jest.mock('./supabase', () => {
  const { createLocalSupabaseMock } = jest.requireActual<
    typeof import('./test-support/local-supabase')
  >('./test-support/local-supabase');

  return createLocalSupabaseMock();
});

const { setup, cleanup, createHostingGroup, createOwnedGroup } = createUs2Fixtures();

let owner: TestAccount;
let member: TestAccount;
let otherMember: TestAccount;

describe('US2 hosting sessions with local Supabase', () => {
  beforeAll(async () => {
    const accounts = await setup();

    owner = accounts.owner;
    member = accounts.member;
    otherMember = accounts.otherMember;
  });

  afterAll(async () => {
    await cleanup();
  });

  it('supports multiple bookings and limits session management to the administrator', async () => {
    const { group, ownerMembershipId, memberMembershipId, otherMembershipId } =
      await createHostingGroup();

    const first = await createSession({
      groupId: group.id,
      plannedHostMembershipId: memberMembershipId,
      startsAt: '2030-06-10T18:00:00Z',
      durationMinutes: 120,
      location: { kind: 'new', address: 'US2 location A' },
      positionChanges: [
        {
          membershipId: ownerMembershipId,
          expectedPosition: 1,
          newPosition: 4,
        },
      ],
    });

    const second = await createSession({
      groupId: group.id,
      plannedHostMembershipId: otherMembershipId,
      startsAt: '2030-06-20T18:00:00Z',
      durationMinutes: 180,
      location: { kind: 'existing', locationId: first.location_id },
    });

    expect(first).toMatchObject({
      group_id: group.id,
      planned_host_membership_id: memberMembershipId,
      actual_host_membership_id: null,
      status: 'scheduled',
    });

    expect(second.location_id).toBe(first.location_id);

    const members = await getActiveMembersForGroup(group.id);

    expect(members.find((membership) => membership.id === ownerMembershipId))?.toMatchObject({
      host_position: 4,
    });

    await saveHostPositions(group.id, [
      {
        membershipId: memberMembershipId,
        expectedPosition: 2,
        newPosition: 3,
      },
      {
        membershipId: otherMembershipId,
        expectedPosition: 3,
        newPosition: 2,
      },
    ]);

    const bookings = await getSessionsForGroup(group.id);

    expect(bookings.map((session) => session.planned_host_membership_id)).toEqual([
      memberMembershipId,
      otherMembershipId,
    ]);

    const updated = await updateSession({
      expectedSession: first,
      plannedHostMembershipId: ownerMembershipId,
      startsAt: '2030-06-11T18:00:00Z',
      durationMinutes: 240,
      location: { kind: 'existing', locationId: first.location_id },
    });

    expect(updated).toMatchObject({
      planned_host_membership_id: ownerMembershipId,
      actual_host_membership_id: null,
      status: 'scheduled',
    });

    expect(Date.parse(updated.starts_at)).toBe(Date.parse('2030-06-11T18:00:00Z'));

    await expect(cancelSession(first)).rejects.toMatchObject({
      code: 'PT409',
    });

    await signIn(member.email, member.password);

    await expect(
      createSession({
        groupId: group.id,
        plannedHostMembershipId: memberMembershipId,
        startsAt: '2030-07-01T18:00:00Z',
        durationMinutes: 120,
        location: { kind: 'existing', locationId: first.location_id },
      }),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(
      updateSession({
        expectedSession: updated,
        plannedHostMembershipId: memberMembershipId,
        startsAt: updated.starts_at,
        durationMinutes: 120,
        location: { kind: 'existing', locationId: updated.location_id },
      }),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(cancelSession(updated)).rejects.toMatchObject({
      code: '42501',
    });

    await expect(designateActualHost(updated, memberMembershipId)).rejects.toMatchObject({
      code: '42501',
    });

    const stored = await getSessionsForGroup(group.id);

    expect(stored).toHaveLength(2);
    expect(stored.find((session) => session.id === updated.id)).toMatchObject(updated);
    expect(stored.find((session) => session.id === second.id)).toMatchObject(second);
  });

  it.each([
    ['unknown membership', '22023', 'membership_foreign'],
    ['foreign membership', '22023', 'membership_foreign'],
    ['inactive member', 'PT409', null],
    ['member who turned off hosting', 'PT409', null],
    ['caller without administrator rights', '42501', null],
    ['unauthenticated caller', '42501', null],
  ])('rejects host changes for %s (%s) atomically', async (scenario, code, hint) => {
    const { group, ownerMembershipId, memberMembershipId } = await createHostingGroup();
    const session = await createSession({
      groupId: group.id,
      plannedHostMembershipId: ownerMembershipId,
      startsAt: '2030-07-01T18:00:00Z',
      durationMinutes: 120,
      location: { kind: 'new', address: 'US2 original location' },
    });

    // Build the proposed order from the administrator's read, before any member changes it.
    const hostingOrder = await getActiveMembersForGroup(group.id);
    const memberSnapshot = hostingOrder.find((membership) => membership.id === memberMembershipId);
    if (!memberSnapshot) {
      throw new Error('Expected to read the member in the hosting order');
    }
    expect(memberSnapshot).toMatchObject({ willing_to_host: true, host_position: 2 });

    let targetMembershipId: string = randomUUID();
    switch (scenario) {
      case 'foreign membership': {
        const { creator } = await createOwnedGroup();
        await setHostingWillingness({
          groupId: creator.group_id,
          expectedWillingness: false,
          newWillingness: true,
        });
        targetMembershipId = creator.id;
        break;
      }
      case 'inactive member':
        await signIn(member.email, member.password);
        await leaveGroup({
          groupId: group.id,
          expectedJoinedAt: memberSnapshot.joined_at,
          expectedAdminMembershipId: ownerMembershipId,
          successorMembershipId: null,
        });
        await signIn(owner.email, owner.password);
        targetMembershipId = memberMembershipId;
        break;
      case 'member who turned off hosting':
        await signIn(member.email, member.password);
        await setHostingWillingness({
          groupId: group.id,
          expectedWillingness: true,
          newWillingness: false,
        });
        await signIn(owner.email, owner.password);
        targetMembershipId = memberMembershipId;
        break;
    }

    const positionsBefore = await getActiveMembersForGroup(group.id);
    if (scenario === 'caller without administrator rights') {
      await signIn(member.email, member.password);
    }
    if (scenario === 'unauthenticated caller') {
      const { error } = await supabase.auth.signOut();
      expect(error).toBeNull();
    }

    const input = {
      groupId: group.id,
      plannedHostMembershipId: targetMembershipId,
      startsAt: '2030-07-02T18:00:00Z',
      durationMinutes: 180,
      location: { kind: 'new', address: 'US2 rejected location' },
      positionChanges: [{ membershipId: ownerMembershipId, expectedPosition: 1, newPosition: 4 }],
    } satisfies CreateSessionInput;

    const expectedError = { code, hint };
    await expect(createSession(input)).rejects.toMatchObject(expectedError);
    await expect(updateSession({ ...input, expectedSession: session })).rejects.toMatchObject(
      expectedError,
    );

    const positionChanges = [
      ...input.positionChanges,
      {
        membershipId: targetMembershipId,
        expectedPosition: memberSnapshot.host_position,
        newPosition: 5,
      },
    ];
    await expect(saveHostPositions(group.id, positionChanges)).rejects.toMatchObject(expectedError);

    // A valid planned host lets the session/location write reach the coupled position save.
    const coupled = { ...input, plannedHostMembershipId: ownerMembershipId, positionChanges };
    await expect(createSession(coupled)).rejects.toMatchObject(expectedError);
    await expect(updateSession({ ...coupled, expectedSession: session })).rejects.toMatchObject(
      expectedError,
    );

    await signIn(owner.email, owner.password);
    await expect(getSessionsForGroup(group.id)).resolves.toEqual([
      { ...session, location: expect.objectContaining({ id: session.location_id }) },
    ]);
    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(positionsBefore);
    const locations = await supabase.from('locations').select('id').eq('group_id', group.id);
    expect(locations.error).toBeNull();
    expect(locations.data).toEqual([{ id: session.location_id }]);
  });

  it('distinguishes invalid session inputs on create and update', async () => {
    const foreign = await createHostingGroup();
    const foreignSession = await createSession({
      groupId: foreign.group.id,
      plannedHostMembershipId: foreign.ownerMembershipId,
      startsAt: '2030-07-01T18:00:00Z',
      durationMinutes: 120,
      location: { kind: 'new', address: 'Foreign location' },
    });
    const { group, ownerMembershipId } = await createHostingGroup();
    const session = await createSession({
      groupId: group.id,
      plannedHostMembershipId: ownerMembershipId,
      startsAt: foreignSession.starts_at,
      durationMinutes: 120,
      location: { kind: 'new', address: 'Original location' },
    });
    const positionsBefore = await getActiveMembersForGroup(group.id);
    const nullPositionChanges = [
      { membership_id: ownerMembershipId, expected_position: 1, new_position: null },
    ];
    const validArgs = {
      planned_host_id: ownerMembershipId,
      session_starts_at: session.starts_at,
      session_duration_minutes: 120,
      session_location_id: session.location_id,
    };

    const cases: {
      overrides: Partial<
        typeof validArgs & { new_location_address: string; position_changes: Json }
      >;
      hint: string;
    }[] = [
      // @ts-expect-error Deliberately pass NULL for the required start timestamp.
      { overrides: { session_starts_at: null }, hint: 'session_start_required' },
      {
        overrides: { new_location_address: 'Second selection' },
        hint: 'location_selection_invalid',
      },
      { overrides: { session_location_id: foreignSession.location_id }, hint: 'location_foreign' },
      { overrides: { session_location_id: randomUUID() }, hint: 'location_foreign' },
      {
        overrides: { session_location_id: undefined, new_location_address: '   ' },
        hint: 'location_address_empty',
      },
      { overrides: { position_changes: {} }, hint: 'position_changes_not_array' },
      {
        overrides: {
          session_location_id: undefined,
          new_location_address: 'Rolled-back location',
          session_duration_minutes: 180,
          position_changes: nullPositionChanges,
        },
        hint: 'host_position_invalid',
      },
    ];

    for (const { overrides, hint } of cases) {
      const args = { ...validArgs, ...overrides };
      const creation = await supabase.rpc('create_session', { ...args, target_group_id: group.id });
      expect(creation.error).toMatchObject({ code: '22023', hint });
      const update = await supabase.rpc('update_session', {
        ...args,
        target_session_id: session.id,
        expected_session: session,
      });
      expect(update.error).toMatchObject({ code: '22023', hint });
    }

    const cancellation = await supabase.rpc('cancel_session', {
      target_session_id: session.id,
      expected_session: session,
      position_changes: {},
    });
    expect(cancellation.error).toMatchObject({ code: '22023', hint: 'position_changes_not_array' });
    const nullPositionCancellation = await supabase.rpc('cancel_session', {
      target_session_id: session.id,
      expected_session: session,
      position_changes: nullPositionChanges,
    });
    expect(nullPositionCancellation.error).toMatchObject({
      code: '22023',
      hint: 'host_position_invalid',
    });
    await expect(designateActualHost(session, foreign.ownerMembershipId)).rejects.toMatchObject({
      code: '22023',
      hint: 'actual_host_invalid',
    });
    await expect(getSessionsForGroup(group.id)).resolves.toEqual([
      { ...session, location: expect.objectContaining({ id: session.location_id }) },
    ]);
    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(positionsBefore);
    const locations = await supabase
      .from('locations')
      .select('id')
      .eq('group_id', group.id)
      .throwOnError();
    expect(locations.data).toEqual([{ id: session.location_id }]);
  });

  it('rolls back the session, new location and positions when a coupled save fails', async () => {
    const { group, ownerMembershipId, memberMembershipId } = await createHostingGroup();

    const before = await getActiveMembersForGroup(group.id);

    await expect(
      createSession({
        groupId: group.id,
        plannedHostMembershipId: memberMembershipId,
        startsAt: '2030-08-01T18:00:00Z',
        durationMinutes: 120,
        location: { kind: 'new', address: 'US2 rollback location' },
        positionChanges: [
          {
            membershipId: ownerMembershipId,
            expectedPosition: 1,
            newPosition: 4,
          },
          {
            membershipId: memberMembershipId,
            expectedPosition: 2,
            newPosition: 3,
          },
        ],
      }),
    ).rejects.toMatchObject({ code: '23505' });

    await expect(getSessionsForGroup(group.id)).resolves.toEqual([]);
    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(before);

    const locations = await supabase.from('locations').select('id').eq('group_id', group.id);

    expect(locations.error).toBeNull();
    expect(locations.data).toEqual([]);
  });
  it('cancels one booking atomically without changing other bookings', async () => {
    const { group, ownerMembershipId, memberMembershipId, otherMembershipId } =
      await createHostingGroup();

    const first = await createSession({
      groupId: group.id,
      plannedHostMembershipId: memberMembershipId,
      startsAt: '2030-09-01T18:00:00Z',
      durationMinutes: 120,
      location: { kind: 'new', address: 'US2 cancellation location' },
    });

    const second = await createSession({
      groupId: group.id,
      plannedHostMembershipId: otherMembershipId,
      startsAt: '2030-09-10T18:00:00Z',
      durationMinutes: 120,
      location: { kind: 'existing', locationId: first.location_id },
    });

    const positionsBefore = await getActiveMembersForGroup(group.id);

    await expect(
      cancelSession(first, [
        {
          membershipId: ownerMembershipId,
          expectedPosition: 1,
          newPosition: 4,
        },
        {
          membershipId: memberMembershipId,
          expectedPosition: 2,
          newPosition: 3,
        },
      ]),
    ).rejects.toMatchObject({ code: '23505' });

    const afterFailure = await getSessionsForGroup(group.id);

    expect(afterFailure.find((session) => session.id === first.id)).toMatchObject(first);

    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(positionsBefore);

    const cancelled = await cancelSession(first, [
      {
        membershipId: memberMembershipId,
        expectedPosition: 2,
        newPosition: 4,
      },
    ]);

    expect(cancelled).toMatchObject({
      id: first.id,
      status: 'cancelled',
      planned_host_membership_id: memberMembershipId,
      actual_host_membership_id: null,
    });

    const stored = await getSessionsForGroup(group.id);

    expect(stored).toHaveLength(2);
    expect(stored.find((session) => session.id === first.id)).toMatchObject(cancelled);
    expect(stored.find((session) => session.id === second.id)).toMatchObject(second);

    const members = await getActiveMembersForGroup(group.id);

    expect(members.find((membership) => membership.id === memberMembershipId)).toMatchObject({
      host_position: 4,
    });

    await expect(confirmSession(cancelled)).rejects.toMatchObject({
      code: '22023',
      hint: 'session_not_scheduled',
    });

    await expect(
      updateSession({
        expectedSession: cancelled,
        plannedHostMembershipId: memberMembershipId,
        startsAt: cancelled.starts_at,
        durationMinutes: 120,
        location: { kind: 'existing', locationId: cancelled.location_id },
      }),
    ).rejects.toMatchObject({ code: '22023', hint: 'session_not_scheduled' });
  });

  it.each(['planned', 'designated'] as const)(
    'rejects early confirmation by the %s host without changing the session or hosting order',
    async (host) => {
      const { group, memberMembershipId, otherMembershipId } = await createHostingGroup();
      const scheduled = await createSession({
        groupId: group.id,
        plannedHostMembershipId: memberMembershipId,
        startsAt: '2099-06-01T18:00:00Z',
        durationMinutes: 120,
        location: { kind: 'new', address: 'US2 future confirmation location' },
      });
      const session =
        host === 'designated' ? await designateActualHost(scheduled, otherMembershipId) : scheduled;
      const caller = host === 'designated' ? otherMember : member;

      await expect(confirmSession(session)).rejects.toMatchObject({ code: '42501' });
      await signIn(caller.email, caller.password);
      const sessionsBefore = await getSessionsForGroup(group.id);
      const membersBefore = await getActiveMembersForGroup(group.id);

      await expect(confirmSession(session)).rejects.toMatchObject({
        code: '22023',
        hint: 'session_not_started',
      });
      await expect(getSessionsForGroup(group.id)).resolves.toEqual(sessionsBefore);
      await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(membersBefore);
    },
  );

  it('allows only the planned host to confirm when no actual host is designated', async () => {
    const { group, memberMembershipId } = await createHostingGroup();

    const session = await createSession({
      groupId: group.id,
      plannedHostMembershipId: memberMembershipId,
      startsAt: '2020-06-01T18:00:00Z',
      durationMinutes: 120,
      location: { kind: 'new', address: 'US2 confirmation location' },
    });

    // Being the administrator does not grant host confirmation authority.
    await expect(confirmSession(session)).rejects.toMatchObject({
      code: '42501',
    });

    await signIn(otherMember.email, otherMember.password);

    await expect(confirmSession(session)).rejects.toMatchObject({
      code: '42501',
    });

    await signIn(member.email, member.password);

    const positionsBefore = await getActiveMembersForGroup(group.id);
    const completed = await confirmSession(session);

    expect(completed).toMatchObject({
      id: session.id,
      planned_host_membership_id: memberMembershipId,
      actual_host_membership_id: memberMembershipId,
      status: 'completed',
    });

    const stored = await getSessionsForGroup(group.id);

    expect(stored.find((entry) => entry.id === session.id)).toMatchObject(completed);

    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(positionsBefore);

    await expect(confirmSession(completed)).rejects.toMatchObject({
      code: '22023',
      hint: 'session_not_scheduled',
    });

    await signIn(owner.email, owner.password);

    await expect(cancelSession(completed)).rejects.toMatchObject({
      code: '22023',
      hint: 'session_not_scheduled',
    });
    await expect(designateActualHost(completed, memberMembershipId)).rejects.toMatchObject({
      code: '22023',
      hint: 'session_not_scheduled',
    });

    await expect(
      updateSession({
        expectedSession: completed,
        plannedHostMembershipId: memberMembershipId,
        startsAt: completed.starts_at,
        durationMinutes: 120,
        location: { kind: 'existing', locationId: completed.location_id },
      }),
    ).rejects.toMatchObject({ code: '22023', hint: 'session_not_scheduled' });
  });

  it('reserves confirmation for the designated actual host and preserves the planned host', async () => {
    const { group, memberMembershipId, otherMembershipId } = await createHostingGroup();

    const session = await createSession({
      groupId: group.id,
      plannedHostMembershipId: memberMembershipId,
      startsAt: '2020-07-01T18:00:00Z',
      durationMinutes: 120,
      location: { kind: 'new', address: 'US2 replacement host location' },
    });

    // Hosting this session does not require permanent rotation willingness.
    await signIn(otherMember.email, otherMember.password);

    await setHostingWillingness({
      groupId: group.id,
      newWillingness: false,
      expectedWillingness: true,
    });

    await signIn(owner.email, owner.password);

    const designated = await designateActualHost(session, otherMembershipId);

    expect(designated).toMatchObject({
      planned_host_membership_id: memberMembershipId,
      actual_host_membership_id: otherMembershipId,
      status: 'scheduled',
    });

    await signIn(member.email, member.password);

    await expect(confirmSession(session)).rejects.toMatchObject({
      code: 'PT409',
    });

    await expect(confirmSession(designated)).rejects.toMatchObject({
      code: '42501',
    });

    await signIn(otherMember.email, otherMember.password);

    const positionsBefore = await getActiveMembersForGroup(group.id);
    const completed = await confirmSession(designated);

    expect(completed).toMatchObject({
      planned_host_membership_id: memberMembershipId,
      actual_host_membership_id: otherMembershipId,
      status: 'completed',
    });

    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(positionsBefore);
  });

  it('rejects one of two concurrent session changes based on the same state', async () => {
    const { group, memberMembershipId, otherMembershipId } = await createHostingGroup();

    const session = await createSession({
      groupId: group.id,
      plannedHostMembershipId: memberMembershipId,
      startsAt: '2030-10-01T18:00:00Z',
      durationMinutes: 120,
      location: { kind: 'new', address: 'US2 concurrent session location' },
    });

    const results = await Promise.allSettled([
      updateSession({
        expectedSession: session,
        plannedHostMembershipId: memberMembershipId,
        startsAt: '2030-10-02T18:00:00Z',
        durationMinutes: 120,
        location: { kind: 'existing', locationId: session.location_id },
      }),
      designateActualHost(session, otherMembershipId),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);

    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);

    for (const result of results) {
      if (result.status === 'rejected') {
        expect(result.reason).toMatchObject({ code: 'PT409' });
      }
    }

    const winner = results.find((result) => result.status === 'fulfilled');

    if (!winner || winner.status !== 'fulfilled') {
      throw new Error('Expected one successful session change');
    }

    const stored = await getSessionsForGroup(group.id);

    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject(winner.value);
  });
});
