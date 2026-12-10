import { isProductionSupabaseUrl } from '@/lib/isProductionSupabaseUrl'

export function isClientDevLoginEnabled(): boolean {
  const activeSupabaseUrl =
    process.env.NODE_ENV === 'development' &&
    process.env.NEXT_PUBLIC_USE_REMOTE_DEV_DB !== 'true'
      ? process.env.NEXT_PUBLIC_LOCAL_SUPABASE_URL
      : process.env.NEXT_PUBLIC_SUPABASE_URL

  return (
    (process.env.NODE_ENV === 'development' ||
      process.env.NEXT_PUBLIC_ENABLE_STAGING_DEV_LOGIN === 'true') &&
    !isProductionSupabaseUrl(activeSupabaseUrl)
  )
}
