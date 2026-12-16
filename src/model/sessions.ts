import type { Database, Json } from './database.types';
import { type HostPositionChange, type Membership, toHostPositionChangesJson } from './memberships';
import { modelRequest } from './model-error';
import { supabase } from './supabase';

export type Session = Database['public']['Tables']['sessions']['Row'];
type Location = Database['public']['Tables']['locations']['Row'];

export type SessionWithLocation = Session & {
  location: Location;
};

export async function optOutOfSession(sessionId: string): Promise<void> {
  await modelRequest(
    () => supabase.rpc('opt_out_of_session', { target_session_id: sessionId }),
    'void',
    'Session opt-out returned an invalid result',
  );
}

export async function getSessionParticipants(sessionId: string): Promise<Membership[]> {
  return modelRequest(
    () => supabase.rpc('get_session_participants', { target_session_id: sessionId }),
    'list',
    'Session participants returned no data',
  );
}

export async function getSessionsForGroup(groupId: string): Promise<SessionWithLocation[]> {
  return modelRequest(
    () =>
      supabase
        .from('sessions')
        .select(
          `
          id,
          group_id,
          location_id,
          starts_at,
          duration_minutes,
          planned_host_membership_id,
          actual_host_membership_id,
          status,
          location:locations!inner(id, group_id, address)
          `,
        )
        .eq('group_id', groupId)
        .order('starts_at', { ascending: true }),
    'list',
    'Session list returned no data',
  );
}

export type SessionLocationInput =
  { kind: 'existing'; locationId: string } | { kind: 'new'; address: string };

export type CreateSessionInput = {
  groupId: string;
  plannedHostMembershipId: string;
  startsAt: string;
  durationMinutes: number;
  location: SessionLocationInput;
  positionChanges?: readonly HostPositionChange[];
};

export type UpdateSessionInput = {
  expectedSession: Session;
  plannedHostMembershipId: string;
  startsAt: string;
  durationMinutes: number;
  location: SessionLocationInput;
  positionChanges?: readonly HostPositionChange[];
};

function toSessionLocationArgs(
  location: SessionLocationInput,
): { session_location_id: string } | { new_location_address: string } {
  if (location.kind === 'existing') {
    return { session_location_id: location.locationId };
  }

  return { new_location_address: location.address };
}

function toSessionStateJson(session: Session): Json {
  return {
    starts_at: session.starts_at,
    duration_minutes: session.duration_minutes,
    location_id: session.location_id,
    planned_host_membership_id: session.planned_host_membership_id,
    actual_host_membership_id: session.actual_host_membership_id,
    status: session.status,
  };
}

export async function createSession(input: CreateSessionInput): Promise<Session> {
  return modelRequest(
    () =>
      supabase.rpc('create_session', {
        target_group_id: input.groupId,
        planned_host_id: input.plannedHostMembershipId,
        session_starts_at: input.startsAt,
        session_duration_minutes: input.durationMinutes,
        ...toSessionLocationArgs(input.location),
        position_changes: toHostPositionChangesJson(input.positionChanges ?? []),
      }),
    'row',
    'Session creation returned no data',
  );
}

export async function updateSession(input: UpdateSessionInput): Promise<Session> {
  return modelRequest(
    () =>
      supabase.rpc('update_session', {
        target_session_id: input.expectedSession.id,
        expected_session: toSessionStateJson(input.expectedSession),
        planned_host_id: input.plannedHostMembershipId,
        session_starts_at: input.startsAt,
        session_duration_minutes: input.durationMinutes,
        ...toSessionLocationArgs(input.location),
        position_changes: toHostPositionChangesJson(input.positionChanges ?? []),
      }),
    'row',
    'Session update returned no data',
  );
}

export async function cancelSession(
  expectedSession: Session,
  positionChanges: readonly HostPositionChange[] = [],
): Promise<Session> {
  return modelRequest(
    () =>
      supabase.rpc('cancel_session', {
        target_session_id: expectedSession.id,
        expected_session: toSessionStateJson(expectedSession),
        position_changes: toHostPositionChangesJson(positionChanges),
      }),
    'row',
    'Session cancellation returned no data',
  );
}

export async function designateActualHost(
  expectedSession: Session,
  actualHostMembershipId: string,
): Promise<Session> {
  return modelRequest(
    () =>
      supabase.rpc('designate_actual_host', {
        target_session_id: expectedSession.id,
        expected_session: toSessionStateJson(expectedSession),
        actual_host_id: actualHostMembershipId,
      }),
    'row',
    'Actual host designation returned no data',
  );
}

export async function confirmSession(expectedSession: Session): Promise<Session> {
  return modelRequest(
    () =>
      supabase.rpc('confirm_session', {
        target_session_id: expectedSession.id,
        expected_session: toSessionStateJson(expectedSession),
      }),
    'row',
    'Session confirmation returned no data',
  );
}
