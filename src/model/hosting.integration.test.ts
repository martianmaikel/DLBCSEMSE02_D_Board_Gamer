/// <reference types="jest" />
/// <reference types="node" />

import {
  admitGroupMember,
  getActiveMembersForGroup,
  saveHostPositions,
  setHostingWillingness,
  signIn,
} from './index';

import type { Json } from './database.types';
import { supabase } from './supabase';
import { createLocalSupabaseMock } from './test-support/local-supabase';
import { createUs2Fixtures, type TestAccount } from './test-support/us2-fixtures';

jest.mock('./supabase', () => {
  const { createLocalSupabaseMock } = jest.requireActual<
    typeof import('./test-support/local-supabase')
  >('./test-support/local-supabase');

  return createLocalSupabaseMock();
});

const { setup, cleanup, createHostingGroup, createOwnedGroup } = createUs2Fixtures();

let owner: TestAccount;
let member: TestAccount;

describe('US2 hosting order with local Supabase', () => {
  beforeAll(async () => {
    const accounts = await setup();

    owner = accounts.owner;
    member = accounts.member;
  });

  afterAll(async () => {
    await cleanup();
  });

  it('allows the administrator to swap positions but not remove a willing member', async () => {
    const { group, ownerMembershipId, memberMembershipId, otherMembershipId } =
      await createHostingGroup();

    const saved = await saveHostPositions(group.id, [
      {
        membershipId: ownerMembershipId,
        expectedPosition: 1,
        newPosition: 2,
      },
      {
        membershipId: memberMembershipId,
        expectedPosition: 2,
        newPosition: 1,
      },
    ]);

    expect(saved).toHaveLength(2);

    const members = await getActiveMembersForGroup(group.id);

    expect(members.map((membership) => [membership.id, membership.host_position])).toEqual([
      [memberMembershipId, 1],
      [ownerMembershipId, 2],
      [otherMembershipId, 3],
    ]);

    const { error } = await supabase.rpc('save_host_positions', {
      target_group_id: group.id,
      position_changes: [
        { membership_id: memberMembershipId, expected_position: 1, new_position: null },
      ],
    });
    expect(error).toMatchObject({ code: '22023', hint: 'host_position_invalid' });

    await supabase
      .from('memberships')
      .update({ willing_to_host: false, host_position: null })
      .eq('id', memberMembershipId);
    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(members);
  });

  it('distinguishes position validation errors from PostgreSQL type conversion errors', async () => {
    const { group, ownerMembershipId } = await createHostingGroup();
    const before = await getActiveMembersForGroup(group.id);
    const change = { membership_id: ownerMembershipId, expected_position: 1, new_position: 4 };
    const cases: { changes: Json; code: string; hint: string | null }[] = [
      { changes: {}, code: '22023', hint: 'position_changes_not_array' },
      { changes: [], code: '22023', hint: 'position_changes_empty' },
      {
        changes: [{ membership_id: ownerMembershipId }],
        code: '22023',
        hint: 'position_change_invalid',
      },
      { changes: [change, change], code: '22023', hint: 'position_membership_ids_invalid' },
      { changes: [{ ...change, new_position: 0 }], code: '22023', hint: 'host_position_invalid' },
      { changes: [{ ...change, membership_id: 'invalid-uuid' }], code: '22P02', hint: null },
      { changes: [{ ...change, new_position: 1.5 }], code: '22P02', hint: null },
    ];

    for (const { changes, code, hint } of cases) {
      const { error } = await supabase.rpc('save_host_positions', {
        target_group_id: group.id,
        position_changes: changes,
      });
      expect(error).toMatchObject({ code, hint });
    }

    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(before);
  });

  it('returns a hint for missing hosting willingness at the RPC boundary', async () => {
    const { group } = await createHostingGroup();
    const { error } = await supabase.rpc('set_hosting_willingness', {
      target_group_id: group.id,
      expected_willingness: true,
      // @ts-expect-error Deliberately pass NULL for the required boolean.
      new_willingness: null,
    });
    expect(error).toMatchObject({ code: '22023', hint: 'hosting_willingness_required' });
  });

  it('rolls back every position change when the final order is invalid', async () => {
    const { group, ownerMembershipId, memberMembershipId } = await createHostingGroup();

    const before = await getActiveMembersForGroup(group.id);

    await expect(
      saveHostPositions(group.id, [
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

    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(before);
  });

  it('rejects one of two concurrent writes based on the same position', async () => {
    const { group, ownerMembershipId, memberMembershipId, otherMembershipId } =
      await createHostingGroup();

    const results = await Promise.allSettled([
      saveHostPositions(group.id, [
        {
          membershipId: ownerMembershipId,
          expectedPosition: 1,
          newPosition: 4,
        },
      ]),
      saveHostPositions(group.id, [
        {
          membershipId: ownerMembershipId,
          expectedPosition: 1,
          newPosition: 5,
        },
      ]),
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
      throw new Error('Expected one successful position update');
    }

    expect(winner.value).toHaveLength(1);

    const winningPosition = winner.value.find(
      (membership) => membership.id === ownerMembershipId,
    )?.host_position;

    expect([4, 5]).toContain(winningPosition);

    const members = await getActiveMembersForGroup(group.id);

    expect(members.map((membership) => [membership.id, membership.host_position])).toEqual([
      [memberMembershipId, 2],
      [otherMembershipId, 3],
      [ownerMembershipId, winningPosition],
    ]);
  });

  it('gives concurrent activations distinct positions in the same group', async () => {
    const { group, creator } = await createOwnedGroup();
    const admitted = await admitGroupMember({
      groupId: group.id,
      userId: member.id,
      expectedMembership: null,
    });
    const { supabase: memberClient } = createLocalSupabaseMock();
    const { error } = await memberClient.auth.signInWithPassword({
      email: member.email,
      password: member.password,
    });
    expect(error).toBeNull();

    const [activatedOwner, activatedMember] = await Promise.all([
      setHostingWillingness({
        groupId: group.id,
        expectedWillingness: false,
        newWillingness: true,
      }),
      memberClient
        .rpc('set_hosting_willingness', {
          target_group_id: group.id,
          expected_willingness: false,
          new_willingness: true,
        })
        .throwOnError(),
    ]);

    expect(activatedOwner.id).toBe(creator.id);
    expect(activatedMember.data?.id).toBe(admitted.id);
    const members = await getActiveMembersForGroup(group.id);
    expect(members.map((membership) => membership.host_position)).toEqual([1, 2]);
    expect(members).toEqual(expect.arrayContaining([activatedOwner, activatedMember.data]));
  });

  it('appends a member who opts back in without filling gaps or renumbering others', async () => {
    const { group, ownerMembershipId, memberMembershipId, otherMembershipId } =
      await createHostingGroup();

    const membersBeforeOptOut = await getActiveMembersForGroup(group.id);
    const positionBeforeOptOut = membersBeforeOptOut.find(
      (membership) => membership.id === memberMembershipId,
    )?.host_position;

    if (positionBeforeOptOut == null) {
      throw new Error('Expected the member to have a host position before opting out');
    }

    await signIn(member.email, member.password);

    const optedOut = await setHostingWillingness({
      groupId: group.id,
      newWillingness: false,
      expectedWillingness: true,
    });

    expect(optedOut).toMatchObject({
      id: memberMembershipId,
      is_active: true,
      willing_to_host: false,
      host_position: null,
    });

    const members = await getActiveMembersForGroup(group.id);

    expect(members.map((membership) => [membership.id, membership.host_position])).toEqual([
      [ownerMembershipId, 1],
      [otherMembershipId, 3],
      [memberMembershipId, null],
    ]);

    await signIn(owner.email, owner.password);

    await expect(
      saveHostPositions(group.id, [
        {
          membershipId: memberMembershipId,
          expectedPosition: positionBeforeOptOut,
          newPosition: 4,
        },
      ]),
    ).rejects.toMatchObject({ code: 'PT409' });

    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(members);

    await expect(
      saveHostPositions(group.id, [
        {
          membershipId: memberMembershipId,
          expectedPosition: null,
          newPosition: 2,
        },
      ]),
    ).rejects.toMatchObject({ code: 'PT409' });

    await signIn(member.email, member.password);
    const reactivated = await setHostingWillingness({
      groupId: group.id,
      expectedWillingness: false,
      newWillingness: true,
    });
    expect(reactivated).toMatchObject({ id: memberMembershipId, host_position: 4 });

    await expect(
      setHostingWillingness({
        groupId: group.id,
        expectedWillingness: true,
        newWillingness: true,
      }),
    ).resolves.toEqual(reactivated);
    expect(
      (await getActiveMembersForGroup(group.id)).map(({ id, host_position }) => [
        id,
        host_position,
      ]),
    ).toEqual([
      [ownerMembershipId, 1],
      [otherMembershipId, 3],
      [memberMembershipId, 4],
    ]);
  });
});
