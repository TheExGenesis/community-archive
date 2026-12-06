import { createTestClient } from './fixtures/test-db-utils'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const postgres = require('postgres') as typeof import('postgres').default
type Sql = ReturnType<typeof postgres>

/**
 * The consent and delete-my-data functions must behave the same with the
 * PostgreSQL tweet corpus present and after it is dropped. Every scenario runs
 * in a transaction that is rolled back, so the "dropped" variant drops the
 * corpus tables (DDL is transactional) without touching the shared database.
 */

const CORPUS_TABLES = [
  'public.tweets',
  'public.likes',
  'public.liked_tweets',
  'public.user_mentions',
  'public.mentioned_users',
  'public.conversations',
  'public.tweet_urls',
  'public.tweet_media',
  'public.quote_tweets',
  'public.retweets',
  'public.followers',
  'public.following',
  'private.tweet_user',
  'private.canonical_ingest_entity_versions',
  'private.canonical_ingest_receipts',
]

class Rollback extends Error {}

const run = `${Date.now()}`.slice(-10)
let sequence = 0
const nextId = (prefix: string) => `${prefix}${run}${String(++sequence).padStart(4, '0')}`

describe('corpus-free consent and delete-my-data functions', () => {
  let sql: Sql

  beforeAll(() => {
    // Reuse the suite's production-target guard before opening direct SQL.
    createTestClient()
    sql = postgres(process.env.TESTS_POSTGRES_CONNECTION_STRING!, {
      max: 1,
      prepare: false,
      onnotice: () => undefined,
    })
  })

  afterAll(async () => {
    await sql.end()
  })

  /** Run a scenario and always roll it back. */
  async function scenario(body: (trx: Sql) => Promise<void>) {
    try {
      await sql.begin(async (trx) => {
        await body(trx as unknown as Sql)
        throw new Rollback()
      })
    } catch (error) {
      if (!(error instanceof Rollback)) throw error
    }
  }

  async function dropCorpus(trx: Sql) {
    await trx.unsafe(`DROP TABLE IF EXISTS ${CORPUS_TABLES.join(', ')} CASCADE`)
    for (const table of CORPUS_TABLES) {
      const [row] = await trx`SELECT to_regclass(${table}) AS oid`
      expect(row.oid).toBeNull()
    }
  }

  /** Act as a signed-in member (PostgREST sets these for every request). */
  async function asMember(trx: Sql, accountId: string) {
    const claims = JSON.stringify({
      sub: '00000000-0000-4000-8000-000000000001',
      role: 'authenticated',
      app_metadata: { provider_id: accountId },
    })
    await trx`SELECT set_config('request.jwt.claims', ${claims}, true)`
    await trx`SET LOCAL ROLE authenticated`
  }

  async function asOperator(trx: Sql) {
    await trx`RESET ROLE`
    await trx`SELECT set_config('request.jwt.claims', '', true)`
  }

  /** An account with two archive uploads and, while it exists, corpus rows. */
  async function seedAccount(trx: Sql, withCorpus: boolean) {
    const accountId = nextId('71')
    const username = `u${accountId.slice(-12)}`
    const otherAccountId = nextId('72')
    const secondOtherAccountId = nextId('72')
    const mentionedId = nextId('73')
    await trx`
      INSERT INTO public.all_account (
        account_id, created_via, username, created_at, account_display_name
      ) VALUES
        (${accountId}, 'test', ${username}, now(), 'Owner'),
        (${otherAccountId}, 'test', ${`o${otherAccountId.slice(-12)}`}, now(), 'Other'),
        (${secondOtherAccountId}, 'test', ${`p${secondOtherAccountId.slice(-12)}`}, now(), 'Other 2')
    `
    // The local seed leaves the identity sequence behind its highest row.
    await trx`
      SELECT setval(
        pg_get_serial_sequence('public.archive_upload', 'id'),
        GREATEST(
          (SELECT COALESCE(MAX(id), 1) FROM public.archive_upload),
          pg_sequence_last_value(pg_get_serial_sequence('public.archive_upload', 'id')::regclass)
        )
      )
    `
    const uploads = await trx`
      INSERT INTO public.archive_upload (account_id, archive_at, username, upload_phase)
      VALUES
        (${accountId}, now() - interval '1 day', ${username}, 'ready_for_commit'),
        (${accountId}, now(), ${username}, 'ready_for_commit')
      RETURNING id::text AS id
    `
    const [keptUpload, deletedUpload] = uploads.map((row) => row.id as string)
    await trx`
      INSERT INTO public.all_profile (account_id, bio, archive_upload_id)
      VALUES (${accountId}, 'bio', ${deletedUpload})
    `
    const tweets = {
      kept: nextId('74'),
      deleted: nextId('74'),
      other: nextId('74'),
      otherReply: nextId('74'),
    }
    if (withCorpus) {
      await trx`
        INSERT INTO public.tweets (
          tweet_id, account_id, created_at, full_text, favorite_count,
          retweet_count, archive_upload_id, reply_to_user_id, reply_to_username
        ) VALUES
          (${tweets.kept}, ${accountId}, now(), 'kept text', 1, 0, ${keptUpload}, NULL, NULL),
          (${tweets.deleted}, ${accountId}, now(), 'deleted text', 1, 0, ${deletedUpload}, NULL, NULL),
          (${tweets.other}, ${otherAccountId}, now(), 'other text', 1, 0, NULL, NULL, NULL),
          (${tweets.otherReply}, ${otherAccountId}, now(), 'reply', 1, 0, NULL, ${accountId}, ${username})
      `
      await trx`
        INSERT INTO public.mentioned_users (user_id, name, screen_name)
        VALUES (${mentionedId}, 'M', 'mentioned'), (${accountId}, 'Owner', ${username})
      `
      for (const [tweetId, upload, related] of [
        [tweets.kept, keptUpload, otherAccountId],
        [tweets.deleted, deletedUpload, secondOtherAccountId],
      ]) {
        await trx`INSERT INTO public.conversations (tweet_id, conversation_id) VALUES (${tweetId}, ${tweetId})`
        await trx`
          INSERT INTO public.tweet_media (media_id, tweet_id, media_url, media_type, archive_upload_id)
          VALUES (${nextId('75')}, ${tweetId}, 'https://pbs.example/m.jpg', 'photo', ${upload})
        `
        await trx`INSERT INTO public.user_mentions (mentioned_user_id, tweet_id) VALUES (${mentionedId}, ${tweetId})`
        await trx`
          INSERT INTO public.tweet_urls (url, expanded_url, display_url, tweet_id)
          VALUES ('https://t.co/x', 'https://example.com', 'example.com', ${tweetId})
        `
        await trx`INSERT INTO private.tweet_user (tweet_id, user_id) VALUES (${tweetId}, 'scraper')`
        await trx`INSERT INTO public.quote_tweets (tweet_id, quoted_tweet_id) VALUES (${tweetId}, ${tweets.other})`
        await trx`INSERT INTO public.retweets (tweet_id, retweeted_tweet_id) VALUES (${tweetId}, ${tweets.other})`
        await trx`INSERT INTO public.liked_tweets (tweet_id, full_text) VALUES (${`9${tweetId}`.slice(0, 19)}, 'liked') ON CONFLICT DO NOTHING`
        await trx`INSERT INTO public.likes (account_id, liked_tweet_id, archive_upload_id) VALUES (${accountId}, ${`9${tweetId}`.slice(0, 19)}, ${upload})`
        await trx`INSERT INTO public.followers (account_id, follower_account_id, archive_upload_id) VALUES (${accountId}, ${related}, ${upload})`
        await trx`INSERT INTO public.following (account_id, following_account_id, archive_upload_id) VALUES (${accountId}, ${related}, ${upload})`
      }
    }
    return {
      accountId,
      username,
      otherAccountId,
      keptUpload,
      deletedUpload,
      tweets,
    }
  }

  async function count(trx: Sql, query: string, ...params: unknown[]) {
    const [row] = await trx.unsafe(query, params as never[])
    return Number(row.count)
  }

  async function purgeRequests(trx: Sql, accountId: string) {
    return trx`
      SELECT purge_scope, archive_upload_id::text AS archive_upload_id, reason,
             purge_state, tweet_ids
      FROM private.archive_clickhouse_graph_purge
      WHERE account_id = ${accountId}
      ORDER BY id
    `
  }

  describe.each([
    ['with the corpus tables', true],
    ['after the corpus tables are dropped', false],
  ])('%s', (_label, withCorpus) => {
    test('an explicit opt-out blocks, tombstones and enqueues the ClickHouse purge', async () => {
      await scenario(async (trx) => {
        const seed = await seedAccount(trx, withCorpus)
        if (!withCorpus) await dropCorpus(trx)

        await trx`
          INSERT INTO public.optin (username, twitter_user_id, opted_in, explicit_optout, opted_out_at)
          VALUES (${seed.username}, ${seed.accountId}, false, true, now())
        `

        const [policy] = await trx`
          SELECT public.policy_account_is_blocked(${seed.accountId}, NULL) AS blocked,
                 public.archive_upload_is_allowed(${seed.accountId}, ${seed.username}) AS allowed
        `
        expect(policy).toEqual({ blocked: true, allowed: false })
        const [block] = await trx`
          SELECT block_source, username FROM tes.blocked_scraping_users
          WHERE account_id = ${seed.accountId}
        `
        expect(block).toEqual({ block_source: 'explicit_optout', username: seed.username })
        const [account] = await trx`
          SELECT username, is_tombstone, created_via FROM public.all_account
          WHERE account_id = ${seed.accountId}
        `
        expect(account).toEqual({ username: '', is_tombstone: true, created_via: 'policy_tombstone' })
        expect(await count(trx, 'SELECT count(*) FROM public.all_profile WHERE account_id = $1', seed.accountId)).toBe(0)
        expect(await count(trx, 'SELECT count(*) FROM public.archive_upload WHERE account_id = $1', seed.accountId)).toBe(0)
        expect(await purgeRequests(trx, seed.accountId)).toEqual([
          { purge_scope: 'account', archive_upload_id: null, reason: 'policy_tombstone', purge_state: 'pending', tweet_ids: [] },
        ])
        expect(
          await count(
            trx,
            `SELECT count(*) FROM private.admin_jobs
             WHERE job_name = 'admin_delete_with_export' AND args->>'username' = $1`,
            seed.username,
          ),
        ).toBe(1)

        if (withCorpus) {
          const owned = await trx`
            SELECT full_text, is_tombstone, archive_upload_id FROM public.tweets
            WHERE account_id = ${seed.accountId}
          `
          expect(owned).toHaveLength(2)
          for (const row of owned) {
            expect(row).toEqual({ full_text: '', is_tombstone: true, archive_upload_id: null })
          }
          const ids = [seed.tweets.kept, seed.tweets.deleted]
          for (const table of [
            'public.conversations', 'public.tweet_media', 'public.user_mentions',
            'public.tweet_urls', 'public.quote_tweets', 'public.retweets', 'private.tweet_user',
          ]) {
            expect(await count(trx, `SELECT count(*) FROM ${table} WHERE tweet_id = ANY($1::text[])`, ids)).toBe(0)
          }
          for (const table of ['public.likes', 'public.followers', 'public.following']) {
            expect(await count(trx, `SELECT count(*) FROM ${table} WHERE account_id = $1`, seed.accountId)).toBe(0)
          }
          const [mention] = await trx`
            SELECT name, screen_name, is_tombstone FROM public.mentioned_users WHERE user_id = ${seed.accountId}
          `
          expect(mention).toEqual({ name: '', screen_name: '', is_tombstone: true })
          const [reply] = await trx`
            SELECT reply_to_username FROM public.tweets WHERE tweet_id = ${seed.tweets.otherReply}
          `
          expect(reply.reply_to_username).toBeNull()
          // Another account's tweet is untouched.
          const [other] = await trx`SELECT full_text, is_tombstone FROM public.tweets WHERE tweet_id = ${seed.tweets.other}`
          expect(other).toEqual({ full_text: 'other text', is_tombstone: false })
        }
      })
    })

    test('the opt-out function is idempotent and still refuses other members', async () => {
      await scenario(async (trx) => {
        const seed = await seedAccount(trx, withCorpus)
        if (!withCorpus) await dropCorpus(trx)
        await trx`SELECT public.tombstone_policy_account(${seed.accountId})`
        await trx`SELECT public.tombstone_policy_account(${seed.accountId})`
        expect((await purgeRequests(trx, seed.accountId)).map((row) => row.reason)).toEqual([
          'policy_tombstone',
          'policy_tombstone',
        ])

        await trx`SAVEPOINT member_call`
        await asMember(trx, seed.otherAccountId)
        await expect(
          trx`SELECT public.tombstone_policy_account(${seed.accountId})`,
        ).rejects.toThrow(/permission denied|Unauthorized/)
        await trx`ROLLBACK TO SAVEPOINT member_call`
      })
    })

    test('delete_user_archive removes the account and enqueues the purge', async () => {
      await scenario(async (trx) => {
        const seed = await seedAccount(trx, withCorpus)
        if (!withCorpus) await dropCorpus(trx)

        await trx`SAVEPOINT other_member`
        await asMember(trx, seed.otherAccountId)
        await expect(
          trx`SELECT public.delete_user_archive(${seed.accountId})`,
        ).rejects.toThrow(/Unauthorized/)
        await trx`ROLLBACK TO SAVEPOINT other_member`

        await asMember(trx, seed.accountId)
        await trx`SELECT public.delete_user_archive(${seed.accountId})`
        await asOperator(trx)

        expect(await count(trx, 'SELECT count(*) FROM public.archive_upload WHERE account_id = $1', seed.accountId)).toBe(0)
        expect(await count(trx, 'SELECT count(*) FROM public.all_profile WHERE account_id = $1', seed.accountId)).toBe(0)
        expect(await count(trx, 'SELECT count(*) FROM public.all_account WHERE account_id = $1', seed.accountId)).toBe(0)
        expect(await purgeRequests(trx, seed.accountId)).toEqual([
          { purge_scope: 'account', archive_upload_id: null, reason: 'delete_user_archive', purge_state: 'pending', tweet_ids: [] },
        ])
        if (withCorpus) {
          expect(await count(trx, 'SELECT count(*) FROM public.tweets WHERE account_id = $1', seed.accountId)).toBe(0)
          for (const table of ['public.conversations', 'public.tweet_media', 'public.user_mentions', 'public.tweet_urls']) {
            expect(
              await count(trx, `SELECT count(*) FROM ${table} WHERE tweet_id = ANY($1::text[])`, [seed.tweets.kept, seed.tweets.deleted]),
            ).toBe(0)
          }
          for (const table of ['public.likes', 'public.followers', 'public.following']) {
            expect(await count(trx, `SELECT count(*) FROM ${table} WHERE account_id = $1`, seed.accountId)).toBe(0)
          }
          expect(await count(trx, 'SELECT count(*) FROM public.tweets WHERE tweet_id = $1', seed.tweets.other)).toBe(1)
        }
      })
    })

    test('delete_single_archive removes one upload and enqueues its purge', async () => {
      await scenario(async (trx) => {
        const seed = await seedAccount(trx, withCorpus)
        if (!withCorpus) await dropCorpus(trx)

        await trx`SAVEPOINT other_member`
        await asMember(trx, seed.otherAccountId)
        await expect(
          trx`SELECT public.delete_single_archive(${seed.accountId}, ${seed.deletedUpload})`,
        ).rejects.toThrow(/Unauthorized/)
        await trx`ROLLBACK TO SAVEPOINT other_member`

        await asMember(trx, seed.accountId)
        await trx`SELECT public.delete_single_archive(${seed.accountId}, ${seed.deletedUpload})`
        await asOperator(trx)

        const uploads = await trx`SELECT id::text AS id FROM public.archive_upload WHERE account_id = ${seed.accountId}`
        expect(uploads.map((row) => row.id)).toEqual([seed.keptUpload])
        const [profile] = await trx`SELECT archive_upload_id::text AS id FROM public.all_profile WHERE account_id = ${seed.accountId}`
        expect(profile.id).toBe(seed.keptUpload)
        expect(await count(trx, 'SELECT count(*) FROM public.all_account WHERE account_id = $1', seed.accountId)).toBe(1)
        expect(await purgeRequests(trx, seed.accountId)).toEqual([
          { purge_scope: 'archive_upload', archive_upload_id: seed.deletedUpload, reason: 'delete_single_archive', purge_state: 'pending', tweet_ids: [] },
        ])
        if (withCorpus) {
          const tweets = await trx`SELECT tweet_id FROM public.tweets WHERE account_id = ${seed.accountId}`
          expect(tweets.map((row) => row.tweet_id)).toEqual([seed.tweets.kept])
          for (const table of ['public.conversations', 'public.tweet_media', 'public.user_mentions', 'public.tweet_urls']) {
            expect(await count(trx, `SELECT count(*) FROM ${table} WHERE tweet_id = $1`, seed.tweets.deleted)).toBe(0)
            expect(await count(trx, `SELECT count(*) FROM ${table} WHERE tweet_id = $1`, seed.tweets.kept)).toBe(1)
          }
          for (const table of ['public.likes', 'public.followers', 'public.following']) {
            const rows = await trx.unsafe(`SELECT archive_upload_id::text AS id FROM ${table} WHERE account_id = $1`, [seed.accountId])
            expect(rows.map((row) => row.id)).toEqual([seed.keptUpload])
          }
        }
      })
    })

    test('delete_own_tweets records the deletion and enqueues a tweet purge', async () => {
      await scenario(async (trx) => {
        const seed = await seedAccount(trx, withCorpus)
        if (!withCorpus) await dropCorpus(trx)
        // A tweet only ClickHouse holds (streamed after the corpus writers stopped).
        const clickHouseOnly = nextId('76')

        await asMember(trx, seed.accountId)
        const [result] = await trx`
          SELECT * FROM public.delete_own_tweets(${[seed.tweets.deleted, clickHouseOnly, ` ${seed.tweets.deleted} `, '']}::text[])
        `
        expect(result.deleted_tweets).toBe(2)
        if (withCorpus) {
          expect(result).toEqual({
            deleted_tweets: 2,
            deleted_conversations: 1,
            deleted_tweet_media: 1,
            deleted_user_mentions: 1,
            deleted_tweet_urls: 1,
            deleted_private_tweet_user: 1,
          })
        } else {
          expect(result).toEqual({
            deleted_tweets: 2,
            deleted_conversations: 0,
            deleted_tweet_media: 0,
            deleted_user_mentions: 0,
            deleted_tweet_urls: 0,
            deleted_private_tweet_user: 0,
          })
        }
        const [ownIds] = await trx`
          SELECT public.own_tweet_deletion_ids(${[seed.tweets.deleted, seed.tweets.kept, clickHouseOnly]}::text[]) AS ids
        `
        expect(ownIds.ids).toEqual([seed.tweets.deleted, clickHouseOnly].sort())
        await asOperator(trx)

        const records = await trx`
          SELECT tweet_id, source FROM private.member_tweet_deletions
          WHERE account_id = ${seed.accountId} ORDER BY tweet_id
        `
        expect(records).toEqual(
          [seed.tweets.deleted, clickHouseOnly].sort().map((tweet_id) => ({ tweet_id, source: 'delete_own_tweets' })),
        )
        expect(await purgeRequests(trx, seed.accountId)).toEqual([
          {
            purge_scope: 'tweets',
            archive_upload_id: null,
            reason: 'delete_own_tweets',
            purge_state: 'pending',
            tweet_ids: [seed.tweets.deleted, clickHouseOnly].sort(),
          },
        ])
        const writerView = await trx`
          SELECT tweet_id, account_id FROM public.policy_deleted_tweet_ids(${[seed.tweets.deleted, seed.tweets.kept]}::text[])
        `
        expect(writerView).toEqual([{ tweet_id: seed.tweets.deleted, account_id: seed.accountId }])
        if (withCorpus) {
          const remaining = await trx`SELECT tweet_id FROM public.tweets WHERE account_id = ${seed.accountId}`
          expect(remaining.map((row) => row.tweet_id)).toEqual([seed.tweets.kept])
        }

        // Asking again only refreshes the record and queues another purge.
        await asMember(trx, seed.accountId)
        await trx`SELECT * FROM public.delete_own_tweets(${[clickHouseOnly]}::text[])`
        await asOperator(trx)
        expect(await count(trx, 'SELECT count(*) FROM private.member_tweet_deletions WHERE account_id = $1', seed.accountId)).toBe(2)
        expect(await purgeRequests(trx, seed.accountId)).toHaveLength(2)
      })
    })

    test('delete_own_tweets refuses invalid and foreign requests without recording anything', async () => {
      await scenario(async (trx) => {
        const seed = await seedAccount(trx, withCorpus)
        if (!withCorpus) await dropCorpus(trx)

        const attempt = async (accountId: string | null, ids: string[], error: RegExp) => {
          await trx`SAVEPOINT attempt`
          if (accountId) await asMember(trx, accountId)
          else {
            await trx`SELECT set_config('request.jwt.claims', ${JSON.stringify({ role: 'authenticated' })}, true)`
            await trx`SET LOCAL ROLE authenticated`
          }
          await expect(trx`SELECT * FROM public.delete_own_tweets(${ids}::text[])`).rejects.toThrow(error)
          await trx`ROLLBACK TO SAVEPOINT attempt`
        }

        await attempt(null, [seed.tweets.deleted], /linked Twitter account/)
        await attempt(seed.accountId, [], /At least one tweet ID/)
        await attempt(
          seed.accountId,
          Array.from({ length: 101 }, (_, i) => String(1000 + i)),
          /At most 100 tweets/,
        )
        await attempt(seed.accountId, ['12-abc'], /cannot be deleted/)
        await attempt(seed.accountId, ['18446744073709551616'], /cannot be deleted/)
        if (withCorpus) {
          // PostgreSQL still knows this tweet belongs to someone else.
          await attempt(seed.accountId, [seed.tweets.deleted, seed.tweets.other], /cannot be deleted/)
        }

        await trx`SAVEPOINT anon_call`
        await trx`SET LOCAL ROLE anon`
        await expect(trx`SELECT * FROM public.delete_own_tweets(${[seed.tweets.deleted]}::text[])`).rejects.toThrow(/permission denied/)
        await trx`ROLLBACK TO SAVEPOINT anon_call`

        await trx`SAVEPOINT writer_lookup`
        await asMember(trx, seed.accountId)
        await expect(trx`SELECT * FROM public.policy_deleted_tweet_ids(${[seed.tweets.deleted]}::text[])`).rejects.toThrow(/permission denied/)
        await trx`ROLLBACK TO SAVEPOINT writer_lookup`

        expect(await count(trx, 'SELECT count(*) FROM private.member_tweet_deletions WHERE account_id = $1', seed.accountId)).toBe(0)
        expect(await purgeRequests(trx, seed.accountId)).toEqual([])
        if (withCorpus) {
          expect(await count(trx, 'SELECT count(*) FROM public.tweets WHERE tweet_id = $1', seed.tweets.deleted)).toBe(1)
        }
      })
    })

    test("a member's deletion records stay private to that member", async () => {
      await scenario(async (trx) => {
        const seed = await seedAccount(trx, withCorpus)
        if (!withCorpus) await dropCorpus(trx)
        const tweetId = nextId('77')
        await asMember(trx, seed.accountId)
        await trx`SELECT * FROM public.delete_own_tweets(${[tweetId]}::text[])`
        await trx`SAVEPOINT direct_read`
        await expect(trx`SELECT count(*) FROM private.member_tweet_deletions`).rejects.toThrow(/permission denied/)
        await trx`ROLLBACK TO SAVEPOINT direct_read`

        await trx`SAVEPOINT other_member`
        await asMember(trx, seed.otherAccountId)
        const [other] = await trx`SELECT public.own_tweet_deletion_ids(${[tweetId]}::text[]) AS ids`
        expect(other.ids).toEqual([])
        await trx`ROLLBACK TO SAVEPOINT other_member`
      })
    })
  })

  test("the archive writer's account-keyed lookup returns only that account's deletions", async () => {
    await scenario(async (trx) => {
      const owner = nextId('79')
      const other = nextId('79')
      const shared = nextId('80')
      const ownerOnly = nextId('80')
      const otherOnly = nextId('80')
      await trx`
        INSERT INTO private.member_tweet_deletions (account_id, tweet_id, source)
        VALUES
          (${owner}, ${shared}, 'delete_own_tweets'),
          (${owner}, ${ownerOnly}, 'operator_backfill'),
          (${other}, ${shared}, 'delete_own_tweets'),
          (${other}, ${otherOnly}, 'delete_own_tweets')
      `
      const lookup = async (accountId: string) => {
        const [row] = await trx`SELECT public.policy_deleted_tweet_ids_for_account(${accountId}) AS ids`
        return row.ids
      }

      await trx`SET LOCAL ROLE service_role`
      expect(await lookup(owner)).toEqual([shared, ownerOnly].sort())
      expect(await lookup(other)).toEqual([shared, otherOnly].sort())
      expect(await lookup(nextId('79'))).toEqual([])
      await trx`RESET ROLE`

      // Invalid input raises instead of returning an empty (fail-open) set.
      for (const bad of [null, '', '12-abc', '01']) {
        await trx`SAVEPOINT bad_account`
        await expect(
          trx`SELECT public.policy_deleted_tweet_ids_for_account(${bad}::text)`,
        ).rejects.toThrow(/numeric account ID is required/)
        await trx`ROLLBACK TO SAVEPOINT bad_account`
      }

      // Members and anonymous callers cannot read anyone's deletion set.
      for (const role of ['authenticated', 'anon']) {
        await trx`SAVEPOINT member_lookup`
        if (role === 'authenticated') await asMember(trx, owner)
        else await trx.unsafe('SET LOCAL ROLE anon')
        await expect(lookup(owner)).rejects.toThrow(/permission denied/)
        await trx`ROLLBACK TO SAVEPOINT member_lookup`
      }
    })
  })

  test('the purge outbox bounds tweet requests and chunks long lists', async () => {
    await scenario(async (trx) => {
      const accountId = nextId('78')
      const ids = Array.from({ length: 250 }, (_, i) => String(5_000_000 + i))
      await trx`SELECT private.enqueue_clickhouse_tweet_purge(${accountId}, ${ids}::text[], 'operator_backfill')`
      const rows = await trx`
        SELECT cardinality(tweet_ids) AS n FROM private.archive_clickhouse_graph_purge
        WHERE account_id = ${accountId} ORDER BY id
      `
      expect(rows.map((row) => row.n)).toEqual([100, 100, 50])

      for (const invalid of [
        trx`INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, reason, tweet_ids) VALUES ('tweets', ${accountId}, 'delete_own_tweets', '{}')`,
        trx`INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, reason, tweet_ids) VALUES ('tweets', ${accountId}, 'delete_own_tweets', '{abc}')`,
        trx`INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, reason, tweet_ids) VALUES ('account', ${accountId}, 'policy_tombstone', '{1}')`,
        trx`INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, reason, tweet_ids) VALUES ('tweets', ${accountId}, 'policy_tombstone', '{1}')`,
      ]) {
        await trx`SAVEPOINT invalid_row`
        await expect(invalid).rejects.toThrow(/check constraint/)
        await trx`ROLLBACK TO SAVEPOINT invalid_row`
      }
    })
  })

  test('delete_own_tweets caps each account at 50 requests per 24 hours', async () => {
    await scenario(async (trx) => {
      const accountId = nextId('79')
      const otherAccountId = nextId('79')
      await asMember(trx, accountId)
      for (let i = 0; i < 50; i += 1) {
        await trx`SELECT * FROM public.delete_own_tweets(${[nextId('80')]}::text[])`
      }
      await trx`SAVEPOINT over_cap`
      await expect(
        trx`SELECT * FROM public.delete_own_tweets(${[nextId('80')]}::text[])`,
      ).rejects.toThrow(/Daily deletion limit reached/)
      await trx`ROLLBACK TO SAVEPOINT over_cap`

      // Another member is unaffected.
      await asMember(trx, otherAccountId)
      await trx`SELECT * FROM public.delete_own_tweets(${[nextId('80')]}::text[])`

      // Requests older than 24 hours no longer count.
      await asOperator(trx)
      await trx`
        UPDATE private.archive_clickhouse_graph_purge
        SET queued_at = now() - interval '25 hours'
        WHERE account_id = ${accountId}
          AND id = (SELECT min(id) FROM private.archive_clickhouse_graph_purge WHERE account_id = ${accountId})
      `
      await asMember(trx, accountId)
      await trx`SELECT * FROM public.delete_own_tweets(${[nextId('80')]}::text[])`
    })
  })

  test("only tweet purges can stop in the 'failed' state", async () => {
    await scenario(async (trx) => {
      const accountId = nextId('81')
      await trx`
        INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, reason, tweet_ids, purge_state)
        VALUES ('tweets', ${accountId}, 'delete_own_tweets', '{1}', 'failed')
      `
      await trx`SAVEPOINT failed_graph`
      await expect(trx`
        INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, reason, purge_state)
        VALUES ('account', ${accountId}, 'policy_tombstone', 'failed')
      `).rejects.toThrow(/check constraint/)
      await trx`ROLLBACK TO SAVEPOINT failed_graph`
    })
  })
})
