// End to end against a local or staging database: one upload per mode of
// ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED, through the worker's claim, commit
// and completion steps. ClickHouse delivery itself is covered by the worker's
// unit tests; here the pending delivery row is the hand-off.
import {
  ArchiveUploadProcessor,
  archiveAccountCounts,
} from '../../services/process_archive/process_archive_upload'
import {
  claimArchiveUpload,
  finishArchiveUpload,
} from '../../services/process_archive/archive_commit_lease'
import { realisticArchive } from '../../services/process_archive/archive_test_fixture'
import { createTestClient } from './fixtures/test-db-utils'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const postgres = require('postgres') as typeof import('postgres').default

const CORPUS_TABLES = [
  'tweets',
  'tweet_media',
  'tweet_urls',
  'user_mentions',
  'quote_tweets',
  'retweets',
  'likes',
  'followers',
  'following',
] as const

describe('ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED end to end', () => {
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`
  const accounts = { on: `91${suffix}`, off: `92${suffix}` }
  let sql: ReturnType<typeof postgres>

  beforeAll(() => {
    // Reuses the suite's production-target guard before opening direct SQL.
    createTestClient()
    sql = postgres(process.env.TESTS_POSTGRES_CONNECTION_STRING!, {
      max: 2,
      prepare: false,
    })
  })

  afterAll(async () => {
    const ids = Object.values(accounts)
    const uploads = await sql`
      SELECT id FROM public.archive_upload WHERE account_id IN ${sql(ids)}
    `
    const uploadIds = uploads.map((row) => row.id)
    if (uploadIds.length) {
      await sql`DELETE FROM private.archive_clickhouse_delivery WHERE archive_upload_id IN ${sql(uploadIds)}`
    }
    await sql`DELETE FROM public.user_mentions WHERE tweet_id IN (SELECT tweet_id FROM public.tweets WHERE account_id IN ${sql(ids)})`
    await sql`DELETE FROM public.tweet_urls WHERE tweet_id IN (SELECT tweet_id FROM public.tweets WHERE account_id IN ${sql(ids)})`
    await sql`DELETE FROM public.tweet_media WHERE tweet_id IN (SELECT tweet_id FROM public.tweets WHERE account_id IN ${sql(ids)})`
    await sql`DELETE FROM public.quote_tweets WHERE tweet_id IN (SELECT tweet_id FROM public.tweets WHERE account_id IN ${sql(ids)})`
    await sql`DELETE FROM public.retweets WHERE tweet_id IN (SELECT tweet_id FROM public.tweets WHERE account_id IN ${sql(ids)})`
    await sql`DELETE FROM public.likes WHERE account_id IN ${sql(ids)}`
    await sql`DELETE FROM public.followers WHERE account_id IN ${sql(ids)}`
    await sql`DELETE FROM public.following WHERE account_id IN ${sql(ids)}`
    await sql`DELETE FROM public.tweets WHERE account_id IN ${sql(ids)}`
    await sql`DELETE FROM public.all_profile WHERE account_id IN ${sql(ids)}`
    await sql`DELETE FROM public.archive_upload WHERE account_id IN ${sql(ids)}`
    await sql`DELETE FROM public.all_account WHERE account_id IN ${sql(ids)}`
    await sql.end()
  })

  async function upload(accountId: string, corpusWrites: boolean) {
    const archive = realisticArchive(40, 25, accountId)
    // The upload client creates the account row before the upload row.
    await sql`
      INSERT INTO public.all_account (account_id, created_via, username, created_at, account_display_name)
      VALUES (${accountId}, 'test', 'fixture_owner', now(), '')
    `
    const [row] = await sql`
      INSERT INTO public.archive_upload (account_id, archive_at, username, upload_phase)
      VALUES (${accountId}, now(), 'fixture_owner', 'ready_for_commit')
      RETURNING id
    `
    const uploadId = Number(row.id)
    const claimId = await claimArchiveUpload(sql, uploadId)
    expect(claimId).toBeTruthy()
    await new ArchiveUploadProcessor(sql, uploadId, { corpusWrites }).processArchive(archive)
    expect(await finishArchiveUpload(sql, uploadId, claimId!, 'completed')).toBe(true)
    return { archive, uploadId }
  }

  async function corpusCounts(accountId: string) {
    const counts: Record<string, number> = {}
    for (const table of CORPUS_TABLES) {
      const [row] = ['tweets', 'likes', 'followers', 'following'].includes(table)
        ? await sql`SELECT count(*)::int AS n FROM ${sql('public.' + table)} WHERE account_id = ${accountId}`
        : await sql`
            SELECT count(*)::int AS n FROM ${sql('public.' + table)}
            WHERE tweet_id IN (SELECT tweet_id FROM public.tweets WHERE account_id = ${accountId})
          `
      counts[table] = row.n
    }
    return counts
  }

  async function appState(accountId: string, uploadId: number) {
    const [account] = await sql`
      SELECT username, created_via, account_display_name, num_tweets,
             num_following, num_followers, num_likes, is_tombstone
      FROM public.all_account WHERE account_id = ${accountId}
    `
    const [profile] = await sql`
      SELECT avatar_media_url, header_media_url, bio, location, website,
             archive_upload_id
      FROM public.all_profile WHERE account_id = ${accountId}
    `
    const [phase] = await sql`
      SELECT upload_phase FROM public.archive_upload WHERE id = ${uploadId}
    `
    const [delivery] = await sql`
      SELECT delivery_state, cardinality(tweet_ids) AS tweet_count
      FROM private.archive_clickhouse_delivery WHERE archive_upload_id = ${uploadId}
    `
    return {
      account,
      profile: { ...profile, archive_upload_id: undefined },
      profileUpload: Number(profile.archive_upload_id),
      phase: phase.upload_phase,
      delivery,
    }
  }

  it('writes the same app state in both modes and the corpus only when enabled', async () => {
    const on = await upload(accounts.on, true)
    const off = await upload(accounts.off, false)

    const stateOn = await appState(accounts.on, on.uploadId)
    const stateOff = await appState(accounts.off, off.uploadId)

    expect(stateOn.phase).toBe('completed')
    expect(stateOff.phase).toBe('completed')
    expect(stateOff.account).toEqual(stateOn.account)
    expect(stateOff.profile).toEqual(stateOn.profile)
    expect(stateOff.profileUpload).toBe(off.uploadId)
    expect(stateOff.account).toMatchObject({
      ...archiveAccountCounts(off.archive),
      is_tombstone: false,
    })
    expect(stateOff.delivery).toEqual({ delivery_state: 'pending', tweet_count: 40 })
    expect(stateOn.delivery).toEqual({ delivery_state: 'pending', tweet_count: 40 })

    const countsOn = await corpusCounts(accounts.on)
    expect(countsOn.tweets).toBe(40)
    expect(countsOn.likes).toBe(25)
    expect(countsOn.followers).toBe(7)
    expect(countsOn.following).toBe(5)
    expect(Object.values(await corpusCounts(accounts.off)).every((n) => n === 0)).toBe(true)
  })
})
