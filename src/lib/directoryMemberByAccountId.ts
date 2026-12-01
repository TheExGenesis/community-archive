import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/database-types'

export type DirectoryMemberRow =
  Database['public']['Functions']['directory_member_by_account_id']['Returns'][number]

export const isMissingFunctionError = (error: { code?: string }) =>
  error.code === 'PGRST202' || error.code === '42883'

/**
 * The directory entry for one account ID, with public.user_directory's
 * membership and opt-out rules but index-driven: a keyed read of the view
 * rebuilds its whole opted-in branch (about a second, and far worse under
 * load). Always a live read: never cache the result as a consent decision.
 *
 * `missing` is true when the function is not deployed yet, so the caller can
 * keep serving through the view. Other errors are returned, never swallowed.
 */
export async function readDirectoryMemberByAccountId(
  client: SupabaseClient<Database>,
  accountId: string,
): Promise<{
  member: DirectoryMemberRow | null
  missing: boolean
  error: { code?: string; message?: string } | null
}> {
  const { data, error } = await client.rpc(
    'directory_member_by_account_id',
    { p_account_id: accountId },
    { get: true },
  )
  if (error) {
    return isMissingFunctionError(error)
      ? { member: null, missing: true, error: null }
      : { member: null, missing: false, error }
  }
  return { member: data?.[0] ?? null, missing: false, error: null }
}
