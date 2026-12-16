import type { Database } from './database.types';
import { ModelError, modelRequest } from './model-error';
import { supabase } from './supabase';

export type Group = Database['public']['Tables']['groups']['Row'];

export async function getGroupsForUser(userId: string): Promise<Group[]> {
  const data = await modelRequest(
    () =>
      supabase
        .from('memberships')
        .select(
          `
          group:groups!memberships_group_id_fkey!inner(
            id,
            name,
            admin_membership_id
          )
          `,
        )
        .eq('user_id', userId)
        .eq('is_active', true),
    'list',
    'Group list returned no data',
  );

  return data.map((membership) => {
    if (!membership?.group) {
      throw new ModelError('unexpected_response', 'Membership returned no group');
    }
    return membership.group;
  });
}

export async function createGroup(name: string): Promise<Group> {
  return modelRequest(
    () => supabase.rpc('create_group', { group_name: name }),
    'row',
    'Group creation returned no data',
  );
}
