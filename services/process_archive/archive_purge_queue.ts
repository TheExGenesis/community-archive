import type postgres from 'postgres'
import { nextTweetPurgeRetry } from './archive_clickhouse'

type Sql = postgres.Sql | postgres.TransactionSql

export interface DuePurgeLimits {
  /** Likes/follows purges (opt-outs, archive deletions) drain only when enabled. */
  graphEnabled: boolean
  graphLimit: number
  tweetLimit: number
}

export interface DuePurgeRow {
  id: string
  purge_scope: 'account' | 'archive_upload' | 'tweets'
  account_id: string
  archive_upload_id: string | null
  reason: string
  attempt_count: number
  tweet_ids: unknown
}

/**
 * Due rows of private.archive_clickhouse_graph_purge, read as two separately
 * limited lists, graph rows first. One shared LIMIT ordered by
 * next_attempt_at let a backlog of member tweet deletions (or tweet purges
 * failing on a missing grant) sort ahead of every opt-out and starve it.
 *
 * tweet_ids is read through to_jsonb so this release also runs against a
 * database that predates the column (the migration ships after it).
 */
export async function selectDuePurgeRequests(
  sql: Sql,
  limits: DuePurgeLimits,
): Promise<{ graph: DuePurgeRow[]; tweets: DuePurgeRow[] }> {
  const select = (scopeIsTweets: boolean, limit: number) => sql`
    SELECT
      purge.id::text AS id,
      purge.purge_scope,
      purge.account_id,
      purge.archive_upload_id::text AS archive_upload_id,
      purge.reason,
      purge.attempt_count,
      COALESCE(to_jsonb(purge.*)->'tweet_ids', '[]'::jsonb) AS tweet_ids
    FROM private.archive_clickhouse_graph_purge AS purge
    WHERE purge.purge_state = 'pending'
      AND purge.next_attempt_at <= now()
      AND (purge.purge_scope = 'tweets') = ${scopeIsTweets}
    ORDER BY purge.next_attempt_at, purge.id
    LIMIT ${Math.max(0, Math.floor(limit))}
  `
  const graph = limits.graphEnabled && limits.graphLimit > 0
    ? await select(false, limits.graphLimit)
    : []
  const tweets = limits.tweetLimit > 0 ? await select(true, limits.tweetLimit) : []
  return {
    graph: graph as unknown as DuePurgeRow[],
    tweets: tweets as unknown as DuePurgeRow[],
  }
}

/**
 * Record a failed tweet purge attempt: back off, or stop in 'failed' after
 * the attempt cap (see nextTweetPurgeRetry).
 */
export async function recordTweetPurgeFailure(
  sql: Sql,
  request: { id: string | number; attempt_count?: number | string | null },
  errorCode: string,
): Promise<'pending' | 'failed'> {
  const next = nextTweetPurgeRetry(Number(request.attempt_count ?? 0))
  const delaySeconds = next.state === 'pending' ? next.delaySeconds : 0
  await sql`
    UPDATE private.archive_clickhouse_graph_purge
    SET
      attempt_count = attempt_count + 1,
      last_error_code = ${errorCode},
      purge_state = ${next.state},
      next_attempt_at = now() + make_interval(secs => ${delaySeconds})
    WHERE id = ${String(request.id)}::bigint
      AND purge_state = 'pending'
  `
  return next.state
}

// Deleted-tweet hold (archive_tweet_hold.ts): a 'tweets' request goes
// pending -> unserved (nothing served; waits for the daily purge) ->
// completed. Waiting is not a failed attempt: attempt_count restarts at 0 when
// a request is unserved and then counts only failed purges, with the same
// 'failed' cap. Every statement here is one autocommit UPDATE or INSERT, so no
// transaction or lock is open while ClickHouse works.

/** pending -> unserved. */
export async function markTweetPurgeUnserved(sql: Sql, id: string | number): Promise<void> {
  await sql`
    UPDATE private.archive_clickhouse_graph_purge
    SET
      purge_state = 'unserved',
      unserved_at = now(),
      attempt_count = 0,
      last_error_code = NULL
    WHERE id = ${String(id)}::bigint
      AND purge_state = 'pending'
  `
}

/** pending or unserved -> completed. */
export async function markTweetPurgeCompleted(
  sql: Sql,
  id: string | number,
  from: 'pending' | 'unserved',
): Promise<void> {
  await sql`
    UPDATE private.archive_clickhouse_graph_purge
    SET
      purge_state = 'completed',
      attempt_count = attempt_count + 1,
      last_error_code = NULL,
      completed_at = now()
    WHERE id = ${String(id)}::bigint
      AND purge_state = ${from}
  `
}

/** unserved -> pending: a tweet is live again, so tombstone and unserve it first. */
export async function markTweetPurgeRepending(
  sql: Sql,
  id: string | number,
  errorCode: string,
): Promise<void> {
  await sql`
    UPDATE private.archive_clickhouse_graph_purge
    SET
      purge_state = 'pending',
      unserved_at = NULL,
      last_error_code = ${errorCode},
      next_attempt_at = now()
    WHERE id = ${String(id)}::bigint
      AND purge_state = 'unserved'
  `
}

/**
 * The purge did not complete the request. Skip codes (server busy, low disk,
 * a failing mutation) record the code only; any other failure counts an
 * attempt and stops in 'failed' at the cap. Either way the next try is the
 * next day's purge.
 */
export async function recordTweetHoldPurgeFailure(
  sql: Sql,
  request: { id: string | number; attempt_count?: number | string | null },
  errorCode: string,
  counts: boolean,
): Promise<'unserved' | 'failed'> {
  const state = counts && nextTweetPurgeRetry(Number(request.attempt_count ?? 0)).state === 'failed'
    ? 'failed'
    : 'unserved'
  await sql`
    UPDATE private.archive_clickhouse_graph_purge
    SET
      attempt_count = attempt_count + ${counts ? 1 : 0},
      last_error_code = ${errorCode},
      purge_state = ${state}
    WHERE id = ${String(request.id)}::bigint
      AND purge_state = 'unserved'
  `
  return state
}

export interface UnservedPurgeRow extends DuePurgeRow {
  purge_scope: 'tweets'
}

/** Requests unserved at least minMinutes before now, oldest first. */
export async function selectUnservedTweetPurges(
  sql: Sql,
  now: Date,
  minMinutes: number,
  limit: number,
): Promise<UnservedPurgeRow[]> {
  const rows = await sql`
    SELECT
      purge.id::text AS id,
      purge.purge_scope,
      purge.account_id,
      purge.archive_upload_id::text AS archive_upload_id,
      purge.reason,
      purge.attempt_count,
      to_jsonb(purge.tweet_ids) AS tweet_ids
    FROM private.archive_clickhouse_graph_purge AS purge
    WHERE purge.purge_state = 'unserved'
      AND purge.unserved_at <= ${now.toISOString()}::timestamptz - make_interval(mins => ${minMinutes})
    ORDER BY purge.unserved_at, purge.id
    LIMIT ${Math.max(0, Math.floor(limit))}
  `
  return rows as unknown as UnservedPurgeRow[]
}

/**
 * Claim today's (UTC) purge. True only for the first caller of the day; the
 * row is committed before the purge starts, so a crash mid-purge does not
 * rerun it the same day (every step is idempotent; tomorrow resumes).
 */
export async function claimTweetHoldPurgeDay(sql: Sql, now: Date): Promise<string | null> {
  const day = now.toISOString().slice(0, 10)
  const rows = await sql`
    INSERT INTO private.archive_tweet_hold_purge_run (run_date)
    VALUES (${day}::date)
    ON CONFLICT (run_date) DO NOTHING
    RETURNING run_date::text
  `
  return rows.length > 0 ? day : null
}

export async function finishTweetHoldPurgeDay(
  sql: Sql,
  day: string,
  requests: number,
  outcome: string,
): Promise<void> {
  await sql`
    UPDATE private.archive_tweet_hold_purge_run
    SET finished_at = now(), requests = ${requests}, outcome = ${outcome}
    WHERE run_date = ${day}::date
  `
}
