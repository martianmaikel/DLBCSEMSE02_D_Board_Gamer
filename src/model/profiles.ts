import type { Database } from './database.types';
import { ModelError, modelRequest } from './model-error';
import { supabase } from './supabase';

export type Profile = Database['public']['Tables']['profiles']['Row'];

export async function getOwnProfile(): Promise<Profile | null> {
  const authData = await modelRequest(
    () => supabase.auth.getUser(),
    'row',
    'Current user lookup returned no data',
    'auth_error',
  );
  const userId = authData.user?.id;

  if (!userId) {
    throw new ModelError('unexpected_response', 'Current user lookup returned no user');
  }

  return modelRequest(
    () => supabase.from('profiles').select('id, username').eq('id', userId).maybeSingle(),
    'optionalRow',
    'Profile lookup returned an invalid result',
  );
}

export async function saveOwnProfile(username: string): Promise<Profile> {
  return modelRequest(
    () => supabase.rpc('save_own_profile', { profile_username: username }),
    'row',
    'Profile save returned no data',
  );
}

export async function getActiveMemberProfilesForGroup(groupId: string): Promise<Profile[]> {
  return modelRequest(
    () => supabase.rpc('get_active_member_profiles', { target_group_id: groupId }),
    'list',
    'Active member profiles returned no data',
  );
}
