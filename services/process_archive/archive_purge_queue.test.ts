import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import postgres from 'postgres'
import { ARCHIVE_TWEET_PURGE_MAX_ATTEMPTS } from './archive_clickhouse'
import {
  recordTweetPurgeFailure,
  selectDuePurgeRequests,
} from './archive_purge_queue'

// Needs a disposable database with the migrations applied, e.g. a local
// Supabase stack: ARCHIVE_LEASE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
// Every scenario runs in a transaction that is rolled back.
const databaseUrl = process.env.ARCHIVE_LEASE_TEST_DATABASE_URL
const db = {
  skip: databaseUrl ? false : 'ARCHIVE_LEASE_TEST_DATABASE_URL is not set',
}
const MEMBER = '990000000000000801'
const OPTED_OUT = '990000000000000802'
let sql: postgres.Sql

class Rollback extends Error {}

async function scenario(body: (trx: postgres.TransactionSql) => Promise<void>) {
  try {
    await sql.begin(async (trx) => {
      // Only this scenario's rows are due.
      await trx`
        UPDATE private.archive_clickhouse_graph_purge
        SET next_attempt_at = now() + interval '1 day'
        WHERE purge_state = 'pending'
      `
      await body(trx)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
}

before(() => {
  if (databaseUrl) sql = postgres(databaseUrl, { max: 1, onnotice: () => {} })
})

after(async () => {
  if (databaseUrl) await sql.end()
})

test('a backlog of failing tweet purges never starves an opt-out purge', db, async () => {
  await scenario(async (trx) => {
    // 30 tweet purges (3,000 deleted tweets) that have been failing for an
    // hour, so they sort ahead of everything else by next_attempt_at.
    for (let i = 0; i < 30; i += 1) {
      await trx`
        INSERT INTO private.archive_clickhouse_graph_purge
          (purge_scope, account_id, reason, tweet_ids, next_attempt_at, attempt_count)
        VALUES ('tweets', ${MEMBER}, 'delete_own_tweets', ${[String(1000 + i)]}::text[],
                now() - interval '1 hour', 3)
      `
    }
    const [optOut] = await trx`
      INSERT INTO private.archive_clickhouse_graph_purge (purge_scope, account_id, reason)
      VALUES ('account', ${OPTED_OUT}, 'policy_tombstone')
      RETURNING id::text AS id
    `

    const due = await selectDuePurgeRequests(trx, {
      graphEnabled: true,
      graphLimit: 20,
      tweetLimit: 10,
    })
    assert.deepEqual(due.graph.map((row) => row.id), [optOut.id])
    assert.equal(due.tweets.length, 10)
    assert.ok(due.tweets.every((row) => row.purge_scope === 'tweets'))
    assert.deepEqual(due.tweets[0].tweet_ids, ['1000'])

    // Graph purges need the likes/follows schema; tweet purges still drain.
    const graphOff = await selectDuePurgeRequests(trx, {
      graphEnabled: false,
      graphLimit: 20,
      tweetLimit: 10,
    })
    assert.equal(graphOff.graph.length, 0)
    assert.equal(graphOff.tweets.length, 10)
  })
})

test('a failing tweet purge backs off, then stops failed and leaves the queue', db, async () => {
  await scenario(async (trx) => {
    const [row] = await trx`
      INSERT INTO private.archive_clickhouse_graph_purge
        (purge_scope, account_id, reason, tweet_ids, attempt_count)
      VALUES ('tweets', ${MEMBER}, 'delete_own_tweets', '{1}', 2)
      RETURNING id::text AS id, attempt_count
    `
    assert.equal(await recordTweetPurgeFailure(trx, row, 'clickhouse_http_403'), 'pending')
    const [backedOff] = await trx`
      SELECT purge_state, attempt_count, last_error_code,
             round(EXTRACT(EPOCH FROM next_attempt_at - now()))::int AS delay
      FROM private.archive_clickhouse_graph_purge WHERE id = ${row.id}
    `
    assert.deepEqual(backedOff, {
      purge_state: 'pending',
      attempt_count: 3,
      last_error_code: 'clickhouse_http_403',
      delay: 1200,
    })

    const last = { id: row.id, attempt_count: ARCHIVE_TWEET_PURGE_MAX_ATTEMPTS - 1 }
    assert.equal(await recordTweetPurgeFailure(trx, last, 'clickhouse_http_403'), 'failed')
    const [failed] = await trx`
      SELECT purge_state FROM private.archive_clickhouse_graph_purge WHERE id = ${row.id}
    `
    assert.equal(failed.purge_state, 'failed')
    const due = await selectDuePurgeRequests(trx, {
      graphEnabled: true,
      graphLimit: 20,
      tweetLimit: 10,
    })
    assert.equal(due.tweets.length, 0)
  })
})
