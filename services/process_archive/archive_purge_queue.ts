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
