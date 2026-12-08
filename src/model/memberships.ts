import type { Database, Json } from './database.types';
import { ModelError, modelRequest } from './model-error';
import { supabase } from './supabase';
export type Membership = Database['public']['Tables']['memberships']['Row'];

// Current members only, including members who are not willing to host.
export async function getActiveMembersForGroup(groupId: string): Promise<Membership[]> {
  return modelRequest(
    () =>
      supabase
        .from('memberships')
        .select('*')
        .eq('group_id', groupId)
        .eq('is_active', true)
        .order('host_position', { ascending: true, nullsFirst: false })
        .order('id', { ascending: true }),
    'list',
    'Active member list returned no data',
  );
}

// Includes former members for historical references and admission checks.
// Row existence must never be interpreted as current membership.
export async function getMembersForGroupIncludingInactive(groupId: string): Promise<Membership[]> {
  return modelRequest(
    () =>
      supabase
        .from('memberships')
        .select('*')
        .eq('group_id', groupId)
        .order('id', { ascending: true }),
    'list',
    'Member list returned no data',
  );
}

export async function isActiveGroupMember(groupId: string, userId: string): Promise<boolean> {
  const data = await modelRequest(
    () =>
      supabase
        .from('memberships')
        .select('id')
        .eq('group_id', groupId)
        .eq('user_id', userId)
        .eq('is_active', true)
        .maybeSingle(),
    'optionalRow',
    'Active membership lookup returned an invalid result',
  );

  return data !== null;
}

export type HostingWillingnessInput = {
  groupId: string;
  newWillingness: boolean;
  expectedWillingness: boolean;
};

export type HostPositionChange = {
  membershipId: string;
  expectedPosition: number | null;
  newPosition: number | null;
};

// Internal serialization helper, also used by session storage operations.
export function toHostPositionChangesJson(changes: readonly HostPositionChange[]): Json {
  return changes.map((change) => ({
    membership_id: change.membershipId,
    expected_position: change.expectedPosition,
    new_position: change.newPosition,
  }));
}

export async function setHostingWillingness(input: HostingWillingnessInput): Promise<Membership> {
  return modelRequest(
    () =>
      supabase.rpc('set_hosting_willingness', {
        target_group_id: input.groupId,
        new_willingness: input.newWillingness,
        expected_willingness: input.expectedWillingness,
      }),
    'row',
    'Hosting willingness update returned no data',
  );
}

export async function saveHostPositions(
  groupId: string,
  changes: readonly HostPositionChange[],
): Promise<Membership[]> {
  return modelRequest(
    () =>
      supabase.rpc('save_host_positions', {
        target_group_id: groupId,
        position_changes: toHostPositionChangesJson(changes),
      }),
    'list',
    'Hosting position update returned no data',
  );
}

export type AdmitGroupMemberInput = {
  groupId: string;
  userId: string;
  expectedMembership: Pick<Membership, 'id' | 'is_active' | 'joined_at'> | null;
};

export type LeaveGroupInput = {
  groupId: string;
  expectedJoinedAt: string | null;
  expectedAdminMembershipId: string | null;
  successorMembershipId: string | null;
};

export type LeaveGroupResult =
  | { groupDeleted: false; membership: Membership; affectedSessionIds: string[] }
  | { groupDeleted: true; membership: null; affectedSessionIds: string[] };

export async function admitGroupMember(input: AdmitGroupMemberInput): Promise<Membership> {
  return modelRequest(
    () =>
      supabase.rpc('admit_group_member', {
        target_group_id: input.groupId,
        target_user_id: input.userId,
        expected_membership:
          input.expectedMembership === null
            ? null
            : {
                id: input.expectedMembership.id,
                is_active: input.expectedMembership.is_active,
                joined_at: input.expectedMembership.joined_at,
              },
      }),
    'row',
    'Member admission returned no data',
  );
}

export async function leaveGroup(input: LeaveGroupInput): Promise<LeaveGroupResult> {
  const { expectedJoinedAt, expectedAdminMembershipId } = input;
  if (expectedJoinedAt === null || expectedAdminMembershipId === null) {
    throw new ModelError(
      'invalid_model_input',
      'Membership joining time and group administrator must be known before leaving',
      { hint: 'leave_group_snapshot_required' },
    );
  }

  const data = await modelRequest(
    () =>
      supabase
        .rpc('leave_group', {
          target_group_id: input.groupId,
          expected_joined_at: expectedJoinedAt,
          expected_admin_id: expectedAdminMembershipId,
          ...(input.successorMembershipId === null
            ? {}
            : { successor_membership_id: input.successorMembershipId }),
        })
        .single(),
    'row',
    'Group departure returned no data',
  );

  if (data.group_deleted === true && data.membership === null) {
    return { groupDeleted: true, membership: null, affectedSessionIds: data.affected_session_ids };
  }

  if (data.group_deleted === false) {
    if (!data.membership) {
      throw new ModelError('unexpected_response', 'Group departure returned no membership');
    }
    return {
      groupDeleted: false,
      membership: data.membership,
      affectedSessionIds: data.affected_session_ids,
    };
  }

  throw new ModelError('unexpected_response', 'Group departure returned an inconsistent result');
}
