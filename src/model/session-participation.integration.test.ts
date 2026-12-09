import { randomUUID } from 'node:crypto';

import {
  admitGroupMember,
  cancelSession,
  confirmSession,
  createSession,
  designateActualHost,
  getActiveMembersForGroup,
  getSessionParticipants,
  getSessionsForGroup,
  leaveGroup,
  optOutOfSession,
  setHostingWillingness,
  signIn,
  updateSession,
  type Session,
} from '@model';

import { supabase } from './supabase';
import { createLocalSupabaseMock } from './test-support/local-supabase';
import { createUs2Fixtures, type TestAccount } from './test-support/us2-fixtures';

jest.mock('./supabase', () => {
  const { createLocalSupabaseMock } = jest.requireActual<
    typeof import('./test-support/local-supabase')
  >('./test-support/local-supabase');

  return createLocalSupabaseMock();
});

const { fixtureAdmin, anonymousClient, setup, cleanup, createHostingGroup } = createUs2Fixtures();

let owner: TestAccount;
let member: TestAccount;
let otherMember: TestAccount;
let outsider: TestAccount;

const responsibleHostError = { code: '22023', hint: 'responsible_host_cannot_opt_out' };
const optedOutHostError = { code: '22023', hint: 'host_has_opted_out' };

// A past start alone does not close a scheduled session to personal opt-outs.
async function schedule(
  groupId: string,
  hostId: string,
  startsAt = '2020-06-10T18:00:00Z',
): Promise<Session> {
  return createSession({
    groupId,
    plannedHostMembershipId: hostId,
    startsAt,
    durationMinutes: 120,
    location: { kind: 'new', address: 'Personal participation test location' },
  });
}

async function leaveAs(account: TestAccount, groupId: string, adminId: string) {
  await signIn(account.email, account.password);
  const members = await getActiveMembersForGroup(groupId);
  const ownMembership = members.find((membership) => membership.user_id === account.id);
  if (!ownMembership) {
    throw new Error('Missing membership for test departure');
  }

  return leaveGroup({
    groupId,
    expectedJoinedAt: ownMembership.joined_at,
    expectedAdminMembershipId: adminId,
    successorMembershipId: null,
  });
}

async function storedOptOuts(sessionId: string) {
  const { data } = await fixtureAdmin
    .from('session_opt_outs')
    .select('*')
    .eq('session_id', sessionId)
    .order('membership_id')
    .throwOnError();
  return data;
}

describe('personal session participation with local Supabase', () => {
  beforeAll(async () => {
    ({ owner, member, otherMember, outsider } = await setup());
  });

  afterAll(async () => {
    await cleanup();
  });

  it('includes all active members by default, regardless of hosting willingness', async () => {
    const { group, ownerMembershipId, otherMembershipId } = await createHostingGroup();
    await signIn(otherMember.email, otherMember.password);
    await setHostingWillingness({
      groupId: group.id,
      newWillingness: false,
      expectedWillingness: true,
    });
    await signIn(owner.email, owner.password);
    const session = await schedule(group.id, ownerMembershipId);

    await expect(getSessionParticipants(session.id)).resolves.toEqual(
      await getActiveMembersForGroup(group.id),
    );
    await expect(storedOptOuts(session.id)).resolves.toEqual([]);

    await leaveAs(otherMember, group.id, ownerMembershipId);
    await signIn(owner.email, owner.password);
    const newcomer = await admitGroupMember({
      groupId: group.id,
      userId: outsider.id,
      expectedMembership: null,
    });
    const participants = await getSessionParticipants(session.id);
    expect(participants).toEqual(await getActiveMembersForGroup(group.id));
    expect(participants.map((membership) => membership.id)).toContain(newcomer.id);
    expect(participants.map((membership) => membership.id)).not.toContain(otherMembershipId);
    await expect(storedOptOuts(session.id)).resolves.toEqual([]);
  });

  it('persists only the caller opt-out idempotently without changing hosts, order or other sessions', async () => {
    const { group, memberMembershipId, otherMembershipId } = await createHostingGroup();
    const first = await schedule(group.id, memberMembershipId);
    const designated = await designateActualHost(first, otherMembershipId);
    const second = await schedule(group.id, memberMembershipId);
    const membersBefore = await getActiveMembersForGroup(group.id);
    const sessionsBefore = await getSessionsForGroup(group.id);

    await signIn(member.email, member.password);
    await expect(optOutOfSession(first.id)).resolves.toBeUndefined();
    await expect(getSessionParticipants(first.id)).resolves.toEqual(
      membersBefore.filter((membership) => membership.id !== memberMembershipId),
    );

    await Promise.all([optOutOfSession(first.id), optOutOfSession(first.id)]);
    await expect(storedOptOuts(first.id)).resolves.toEqual([
      { session_id: first.id, membership_id: memberMembershipId, group_id: group.id },
    ]);
    await expect(getSessionParticipants(second.id)).resolves.toEqual(membersBefore);
    await expect(storedOptOuts(second.id)).resolves.toEqual([]);
    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(membersBefore);
    await expect(getSessionsForGroup(group.id)).resolves.toEqual(sessionsBefore);

    await signIn(otherMember.email, otherMember.password);
    await expect(optOutOfSession(first.id)).rejects.toMatchObject(responsibleHostError);
    await signIn(owner.email, owner.password);
    await optOutOfSession(first.id);
    await expect(getSessionParticipants(first.id)).resolves.toEqual(
      membersBefore.filter((membership) => membership.id === otherMembershipId),
    );
    const stored = await fixtureAdmin.from('sessions').select('*').eq('id', first.id).single();
    expect(stored.error).toBeNull();
    expect(stored.data).toEqual(designated);
    await expect(getActiveMembersForGroup(group.id)).resolves.toEqual(membersBefore);
    await expect(getSessionParticipants(second.id)).resolves.toEqual(membersBefore);
  });

  it('only blocks the responsible host from opting out across consecutive replacements', async () => {
    const { group, ownerMembershipId, memberMembershipId, otherMembershipId } =
      await createHostingGroup();
    const original = await schedule(group.id, ownerMembershipId);
    await expect(optOutOfSession(original.id)).rejects.toMatchObject(responsibleHostError);

    const first = await designateActualHost(original, memberMembershipId);
    expect(first.planned_host_membership_id).toBe(ownerMembershipId);
    await optOutOfSession(original.id);
    await signIn(member.email, member.password);
    await expect(optOutOfSession(original.id)).rejects.toMatchObject(responsibleHostError);

    await signIn(owner.email, owner.password);
    const second = await designateActualHost(first, otherMembershipId);
    expect(second.planned_host_membership_id).toBe(ownerMembershipId);
    expect(second.actual_host_membership_id).toBe(otherMembershipId);
    await signIn(member.email, member.password);
    await optOutOfSession(original.id);
    await signIn(otherMember.email, otherMember.password);
    await expect(optOutOfSession(original.id)).rejects.toMatchObject(responsibleHostError);

    expect((await storedOptOuts(original.id))?.map((row) => row.membership_id)).toEqual(
      [ownerMembershipId, memberMembershipId].sort(),
    );
  });

  it('rejects new assignments of an opted-out member but allows metadata edits with the old planned host', async () => {
    const { group, ownerMembershipId, memberMembershipId, otherMembershipId } =
      await createHostingGroup();
    const original = await schedule(group.id, ownerMembershipId);
    const replaced = await designateActualHost(original, otherMembershipId);
    await optOutOfSession(original.id);
    await signIn(member.email, member.password);
    await optOutOfSession(original.id);
    const optOuts = await storedOptOuts(original.id);

    await signIn(owner.email, owner.password);
    const edit = {
      expectedSession: replaced,
      plannedHostMembershipId: ownerMembershipId,
      startsAt: '2020-06-11T19:00:00Z',
      durationMinutes: 90,
      location: { kind: 'new', address: 'Updated participation test location' } as const,
    };
    await expect(
      updateSession({ ...edit, plannedHostMembershipId: memberMembershipId }),
    ).rejects.toMatchObject(optedOutHostError);
    await expect(designateActualHost(replaced, ownerMembershipId)).rejects.toMatchObject(
      optedOutHostError,
    );

    const updated = await updateSession(edit);
    expect(updated).toMatchObject({
      planned_host_membership_id: ownerMembershipId,
      actual_host_membership_id: otherMembershipId,
      duration_minutes: 90,
    });
    expect(new Date(updated.starts_at).toISOString()).toBe('2020-06-11T19:00:00.000Z');
    expect(updated.location_id).not.toBe(replaced.location_id);
    await expect(storedOptOuts(original.id)).resolves.toEqual(optOuts);
  });

  it.each(['left', 'disabled hosting'] as const)(
    'allows metadata edits without reassigning the replaced planned host who %s',
    async (change) => {
      const { group, ownerMembershipId, memberMembershipId, otherMembershipId } =
        await createHostingGroup();
      const original = await schedule(group.id, memberMembershipId);
      const replaced = await designateActualHost(original, otherMembershipId);
      const stillResponsible = await schedule(group.id, memberMembershipId);
      const anotherSession = await schedule(group.id, ownerMembershipId);

      await signIn(member.email, member.password);
      if (change === 'left') {
        await leaveAs(member, group.id, ownerMembershipId);
      } else {
        await setHostingWillingness({
          groupId: group.id,
          expectedWillingness: true,
          newWillingness: false,
        });
      }

      await signIn(owner.email, owner.password);
      const edit = {
        plannedHostMembershipId: memberMembershipId,
        startsAt: '2020-06-11T19:00:00Z',
        durationMinutes: 90,
        location: { kind: 'new', address: 'Location after host replacement' } as const,
      };
      const updated = await updateSession({ ...edit, expectedSession: replaced });
      expect(updated).toMatchObject({
        planned_host_membership_id: memberMembershipId,
        actual_host_membership_id: otherMembershipId,
        duration_minutes: 90,
      });
      expect(new Date(updated.starts_at).toISOString()).toBe('2020-06-11T19:00:00.000Z');
      expect(updated.location_id).not.toBe(replaced.location_id);

      await expect(
        updateSession({ ...edit, expectedSession: anotherSession }),
      ).rejects.toMatchObject({ code: 'PT409' });
      await expect(
        updateSession({ ...edit, expectedSession: stillResponsible }),
      ).rejects.toMatchObject({ code: 'PT409' });
    },
  );

  it.each(['planned', 'actual'] as const)(
    'allows only one of concurrent opt-out and %s host assignment to succeed',
    async (role) => {
      const { group, ownerMembershipId, memberMembershipId } = await createHostingGroup();
      const session = await schedule(group.id, ownerMembershipId);
      const { supabase: participantClient } = createLocalSupabaseMock();
      const { error } = await participantClient.auth.signInWithPassword({
        email: member.email,
        password: member.password,
      });
      if (error) throw error;

      const [optOut, assignment] = await Promise.allSettled([
        participantClient
          .rpc('opt_out_of_session', { target_session_id: session.id })
          .throwOnError(),
        role === 'planned'
          ? updateSession({
              expectedSession: session,
              plannedHostMembershipId: memberMembershipId,
              startsAt: session.starts_at,
              durationMinutes: 120,
              location: { kind: 'existing', locationId: session.location_id },
            })
          : designateActualHost(session, memberMembershipId),
      ]);

      const { data: stored } = await fixtureAdmin
        .from('sessions')
        .select('*')
        .eq('id', session.id)
        .single()
        .throwOnError();
      const responsibleHostId =
        stored?.actual_host_membership_id ?? stored?.planned_host_membership_id;
      if (optOut.status === 'fulfilled') {
        expect(assignment).toMatchObject({ status: 'rejected', reason: optedOutHostError });
        expect(responsibleHostId).toBe(ownerMembershipId);
        await expect(storedOptOuts(session.id)).resolves.toEqual([
          { session_id: session.id, membership_id: memberMembershipId, group_id: group.id },
        ]);
      } else {
        expect(optOut.reason).toMatchObject(responsibleHostError);
        expect(assignment.status).toBe('fulfilled');
        expect(responsibleHostId).toBe(memberMembershipId);
        await expect(storedOptOuts(session.id)).resolves.toEqual([]);
      }
    },
  );

  it('requires active membership in the session group for reads and opt-outs', async () => {
    const { group, ownerMembershipId, memberMembershipId } = await createHostingGroup();
    const session = await schedule(group.id, ownerMembershipId);

    for (const rpc of ['opt_out_of_session', 'get_session_participants'] as const) {
      const result = await anonymousClient.rpc(rpc, { target_session_id: session.id });
      expect(result.error?.code).toBe('42501');
    }

    // Active membership elsewhere grants no access to this session.
    const otherGroup = await createHostingGroup();
    await admitGroupMember({
      groupId: otherGroup.group.id,
      userId: outsider.id,
      expectedMembership: null,
    });
    await signIn(outsider.email, outsider.password);
    for (const operation of [optOutOfSession, getSessionParticipants]) {
      await expect(operation(session.id)).rejects.toMatchObject({ code: '42501' });
    }

    await signIn(member.email, member.password);
    await optOutOfSession(session.id);
    await leaveAs(member, group.id, ownerMembershipId);
    for (const operation of [optOutOfSession, getSessionParticipants]) {
      await expect(operation(session.id)).rejects.toMatchObject({ code: '42501' });
    }

    await signIn(owner.email, owner.password);
    await expect(optOutOfSession(randomUUID())).rejects.toMatchObject({ code: '42501' });
    await expect(getSessionParticipants(randomUUID())).rejects.toMatchObject({ code: '42501' });
    await expect(storedOptOuts(session.id)).resolves.toEqual([
      { session_id: session.id, membership_id: memberMembershipId, group_id: group.id },
    ]);
  });

  it('clears only the departing membership’s future scheduled opt-outs and preserves history on rejoining', async () => {
    const { group, ownerMembershipId, memberMembershipId, otherMembershipId } =
      await createHostingGroup();
    const otherGroup = await createHostingGroup();
    const futureStart = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const future = await schedule(group.id, ownerMembershipId, futureStart);
    const past = await schedule(group.id, ownerMembershipId);
    const completed = await schedule(group.id, ownerMembershipId);
    const cancelled = await schedule(group.id, ownerMembershipId, futureStart);
    const elsewhere = await schedule(
      otherGroup.group.id,
      otherGroup.ownerMembershipId,
      futureStart,
    );

    await signIn(otherMember.email, otherMember.password);
    await optOutOfSession(future.id);
    await signIn(member.email, member.password);
    for (const session of [future, past, completed, cancelled, elsewhere]) {
      await optOutOfSession(session.id);
    }

    await signIn(owner.email, owner.password);
    await confirmSession(completed);
    await cancelSession(cancelled);

    const futureOptOuts = [
      { session_id: future.id, membership_id: otherMembershipId, group_id: group.id },
    ];
    const retainedOptOuts = [past, completed, cancelled, elsewhere].map((session) => ({
      session_id: session.id,
      membership_id:
        session.group_id === group.id ? memberMembershipId : otherGroup.memberMembershipId,
      group_id: session.group_id,
    }));

    const departure = await leaveAs(member, group.id, ownerMembershipId);
    if (departure.groupDeleted) {
      throw new Error('Expected the group to remain after departure');
    }
    expect(departure.affectedSessionIds).toEqual([]);
    await expect(storedOptOuts(future.id)).resolves.toEqual(futureOptOuts);
    for (const optOut of retainedOptOuts) {
      await expect(storedOptOuts(optOut.session_id)).resolves.toEqual([optOut]);
    }

    await signIn(owner.email, owner.password);
    await updateSession({
      expectedSession: past,
      plannedHostMembershipId: ownerMembershipId,
      startsAt: futureStart,
      durationMinutes: 120,
      location: { kind: 'existing', locationId: past.location_id },
    });
    await expect(storedOptOuts(past.id)).resolves.toEqual([
      { session_id: past.id, membership_id: memberMembershipId, group_id: group.id },
    ]);

    const rejoined = await admitGroupMember({
      groupId: group.id,
      userId: member.id,
      expectedMembership: departure.membership,
    });
    expect(rejoined).toMatchObject({ id: memberMembershipId, is_active: true });
    await expect(storedOptOuts(future.id)).resolves.toEqual(futureOptOuts);
    for (const optOut of retainedOptOuts) {
      await expect(storedOptOuts(optOut.session_id)).resolves.toEqual([optOut]);
    }
    expect((await getSessionParticipants(future.id)).map((row) => row.id)).toContain(rejoined.id);
    expect((await getSessionParticipants(past.id)).map((row) => row.id)).not.toContain(rejoined.id);
  });

  it('blocks direct client reads, forged opt-outs, changes and withdrawal', async () => {
    const { group, ownerMembershipId, memberMembershipId } = await createHostingGroup();
    const session = await schedule(group.id, ownerMembershipId);
    await signIn(member.email, member.password);
    await optOutOfSession(session.id);

    for (const client of [supabase, anonymousClient]) {
      const read = await client.from('session_opt_outs').select('*');
      expect(read.error?.code).toBe('42501');
      const forged = await client.from('session_opt_outs').insert({
        session_id: session.id,
        membership_id: ownerMembershipId,
        group_id: group.id,
      });
      expect(forged.error?.code).toBe('42501');
      const update = await client
        .from('session_opt_outs')
        .update({ membership_id: ownerMembershipId })
        .eq('session_id', session.id);
      expect(update.error?.code).toBe('42501');
      const withdrawal = await client
        .from('session_opt_outs')
        .delete()
        .eq('session_id', session.id);
      expect(withdrawal.error?.code).toBe('42501');
    }
    await expect(storedOptOuts(session.id)).resolves.toEqual([
      { session_id: session.id, membership_id: memberMembershipId, group_id: group.id },
    ]);
  });

  it.each(['cancelled', 'completed'] as const)(
    'rejects new and repeated opt-outs once a session is %s',
    async (status) => {
      const { group, ownerMembershipId } = await createHostingGroup();
      for (const previouslyOptedOut of [false, true]) {
        await signIn(owner.email, owner.password);
        const session = await schedule(group.id, ownerMembershipId);
        if (previouslyOptedOut) {
          await signIn(member.email, member.password);
          await optOutOfSession(session.id);
          await signIn(owner.email, owner.password);
        }
        const updated =
          status === 'cancelled' ? await cancelSession(session) : await confirmSession(session);
        await signIn(member.email, member.password);
        await expect(optOutOfSession(session.id)).rejects.toMatchObject({
          code: '22023',
          hint: 'session_not_scheduled',
        });
        expect(await storedOptOuts(session.id)).toHaveLength(previouslyOptedOut ? 1 : 0);
        const stored = await fixtureAdmin
          .from('sessions')
          .select('*')
          .eq('id', session.id)
          .single();
        expect(stored.error).toBeNull();
        expect(stored.data).toEqual(updated);
      }
    },
  );

  it('enforces uniqueness and same-group session and membership references in the database', async () => {
    const first = await createHostingGroup();
    const firstSession = await schedule(first.group.id, first.ownerMembershipId);
    const second = await createHostingGroup();
    const secondSession = await schedule(second.group.id, second.ownerMembershipId);

    const valid = {
      session_id: firstSession.id,
      membership_id: first.memberMembershipId,
      group_id: first.group.id,
    };
    await fixtureAdmin.from('session_opt_outs').insert(valid).throwOnError();
    const duplicate = await fixtureAdmin.from('session_opt_outs').insert(valid);
    expect(duplicate.error?.code).toBe('23505');

    for (const invalid of [
      { ...valid, membership_id: second.ownerMembershipId },
      { ...valid, session_id: secondSession.id },
      { ...valid, membership_id: randomUUID() },
      { ...valid, session_id: randomUUID() },
    ]) {
      const result = await fixtureAdmin.from('session_opt_outs').insert(invalid);
      expect(result.error?.code).toBe('23503');
    }
    await expect(storedOptOuts(firstSession.id)).resolves.toEqual([valid]);
    await expect(storedOptOuts(secondSession.id)).resolves.toEqual([]);
  });

  it('cascades opt-outs through sessions on the last active departure without affecting other groups', async () => {
    const first = await createHostingGroup();
    const firstSession = await schedule(first.group.id, first.otherMembershipId);
    await optOutOfSession(firstSession.id);
    await signIn(member.email, member.password);
    await optOutOfSession(firstSession.id);

    const second = await createHostingGroup();
    const secondSession = await schedule(second.group.id, second.memberMembershipId);
    await optOutOfSession(secondSession.id);
    const retainedOptOuts = await storedOptOuts(secondSession.id);
    const retainedMembers = await getActiveMembersForGroup(second.group.id);
    const retainedSessions = await getSessionsForGroup(second.group.id);

    expect(await leaveAs(member, first.group.id, first.ownerMembershipId)).toMatchObject({
      groupDeleted: false,
      affectedSessionIds: [],
    });
    await leaveAs(otherMember, first.group.id, first.ownerMembershipId);
    expect(await storedOptOuts(firstSession.id)).toHaveLength(2);
    await expect(leaveAs(owner, first.group.id, first.ownerMembershipId)).resolves.toEqual({
      groupDeleted: true,
      membership: null,
      affectedSessionIds: [],
    });

    await expect(storedOptOuts(firstSession.id)).resolves.toEqual([]);
    for (const table of ['sessions', 'memberships', 'locations'] as const) {
      const result = await fixtureAdmin.from(table).select('*').eq('group_id', first.group.id);
      expect(result.error).toBeNull();
      expect(result.data).toEqual([]);
    }
    const deletedGroup = await fixtureAdmin.from('groups').select('*').eq('id', first.group.id);
    expect(deletedGroup.error).toBeNull();
    expect(deletedGroup.data).toEqual([]);
    await expect(getSessionParticipants(firstSession.id)).rejects.toMatchObject({ code: '42501' });
    await expect(storedOptOuts(secondSession.id)).resolves.toEqual(retainedOptOuts);
    await expect(getActiveMembersForGroup(second.group.id)).resolves.toEqual(retainedMembers);
    await expect(getSessionsForGroup(second.group.id)).resolves.toEqual(retainedSessions);
  });
});
