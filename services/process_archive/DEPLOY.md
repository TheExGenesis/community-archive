# Deployment Guide - Process Archive Service

This guide walks you through deploying the process_archive service to a server for cronjob execution.

## Multi-image repair

The PostgreSQL processor and ClickHouse/canonical archive adapter share the
same extraction rule: prefer `extended_entities.media` so all attachments survive.
The helper lives beside the worker so the flattened Docker layout can import it.

The historical audit is read-only and defaults to ten completed uploads:

```bash
pnpm tsx scripts/repair_archive_media.mts --limit=10
pnpm tsx scripts/repair_archive_media.mts --username=example
```

`--apply` is disabled. This older audit reads the current archive object by
username, so it is only a candidate finder, not proof of historical version
completeness. Historical repair must use stable owner identity, current consent,
and the canonical ingestion contract for both sinks; do not restore media with
an isolated PostgreSQL upsert. Review a bounded replay separately.

## Prerequisites

- **Server with Docker installed** (Linux/Ubuntu recommended)
- **Supabase project** with database access
- **SSH access** to your server
- **Git** (for code deployment)

## Step 1: Server Setup

### Install Docker (Ubuntu/Debian)

```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Install Docker
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh

# Add your user to docker group (avoid sudo)
sudo usermod -aG docker $USER

# Install Docker Compose plugin
sudo apt install docker-compose-plugin -y

# Logout and login again for group changes to take effect
exit
```

### Verify Docker Installation

```bash
# Test Docker
docker --version

# Test Docker Compose
docker compose version

# Test Docker without sudo
docker run hello-world
```

## Step 2: Deploy Code to Server

### Option A: Git Clone (Recommended)

```bash
# Clone your repository
git clone https://github.com/your-username/your-repo.git
cd your-repo/services/process_archive

# Or if deploying from a specific branch
git clone -b your-branch https://github.com/your-username/your-repo.git
```

### Option B: SCP/SFTP Upload

```bash
# From your local machine
scp -r services/process_archive user@your-server:/home/user/
```

### Option C: Manual Upload

Upload the entire `services/process_archive/` directory to your server.

## Step 3: Environment Configuration

### Get Supabase Credentials

1. **Go to your Supabase Dashboard**
2. **Settings → Database → Connection string**
   - Copy the PostgreSQL connection string
3. **Settings → API**
   - Copy Project URL, anon key, and service role key

### Configure Environment

```bash
cd /path/to/services/process_archive

# Copy environment template
cp env.example .env

# Edit environment file
nano .env
```

**Fill in your `.env` file:**
```bash
# Supabase Database Configuration (REQUIRED)
POSTGRES_CONNECTION_STRING=postgresql://postgres:[YOUR_PASSWORD]@db.[YOUR_PROJECT_REF].supabase.co:5432/postgres

# Supabase Configuration (REQUIRED)
NEXT_PUBLIC_SUPABASE_URL=https://[YOUR_PROJECT_REF].supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
SUPABASE_SERVICE_ROLE=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...

# Independent new-archive ClickHouse sink. Keep false until the PostgreSQL
# delivery-state migration and ClickHouse tombstone columns are verified.
ARCHIVE_CLICKHOUSE_SINK_ENABLED=false
ARCHIVE_CLICKHOUSE_RETRY_BATCH=5
# Likes/follows delivery and deletion purges (see "ClickHouse likes and follows").
ARCHIVE_CLICKHOUSE_GRAPH_ENABLED=false
ARCHIVE_CLICKHOUSE_GRAPH_PURGE_BATCH=20
# PostgreSQL tweet corpus writes (see "PostgreSQL corpus writes"). Default true.
ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED=true
CLICKHOUSE_URL=http://clickhouse-host:8123
CLICKHOUSE_DATABASE=community_archive
CLICKHOUSE_USER=archive_ingestor
CLICKHOUSE_PASSWORD=replace-with-runtime-secret

# Performance Configuration (OPTIONAL)
LOG_LEVEL=info
PG_BATCH_SIZE=1000
MEMORY_BATCH_SIZE=3000
MAX_MEMORY_MB=2000

NODE_ENV=production

# Docker-specific Configuration (OPTIONAL)
ARCHIVE_DATA_PATH=./data
```

The production ClickHouse HTTP listener remains on host loopback. The checked-in
Compose service and direct Docker fallback therefore use host networking; do
not replace this with a public bind or published ClickHouse port.

### Secure Your Environment File

```bash
# Set proper permissions
chmod 600 .env

# Verify only you can read it
ls -la .env
# Should show: -rw------- 1 user user
```

## Step 4: Build and Test

### Build Docker Image

```bash
# Build the image (builds from project root)
./docker-build.sh

# Or manually from the process_archive directory:
cd ../../
docker build -f services/process_archive/Dockerfile -t process-archive .
cd services/process_archive

# Or use npm script:
npm run docker:build
```

> **Note**: The Docker build context is set to the project root so the worker
> can copy the shared `src/` utilities. Runtime secrets are supplied through
> the environment; they are not baked into the image.

### Test Run

```bash
# Test the service
./docker-run.sh

# Check logs
tail -f logs/execution.log
tail -f logs/process_archive.log
```

### Verify the explicit opt-out gate

Before promoting a new worker image, exercise the privacy gate with a staging
account whose `public.optin.explicit_optout` value is true. Move one of that
account's uploads to `ready_for_commit`, run the worker once, and verify:

- the upload moves to `completed` after the transaction commits;
- the account row and every authored tweet ID from the archive exist only as
  content-free policy tombstones;
- no profile, media, URL, mention, like, follower, following, quote, or retweet
payload authored by the blocked owner was written.

The ClickHouse path is an independent sink from the same uploaded archive; it
must never reconstruct content by reading PostgreSQL tweet/profile rows. Before
setting `ARCHIVE_CLICKHOUSE_SINK_ENABLED=true`, verify the ClickHouse writer can
insert into the nine canonical archive tables and that `is_tombstone UInt8`
exists on `account_observations`, `tweet_content_versions`, and
`tweet_analytics_versions`. A ClickHouse outage must not roll back a successful
PostgreSQL archive insertion: the content-free
`private.archive_clickhouse_delivery` row remains pending and a later cron run
reloads the original private archive. If that archive has been removed after an
opt-out, the stored account/tweet IDs are sufficient to deliver tombstones but
never to reconstruct allowed content.

This rollout applies only to uploads processed after the delivery-state
migration. Do not seed the delivery table from completed uploads; historical
tombstoning and replay require separate approval.

### ClickHouse likes and follows

`ARCHIVE_CLICKHOUSE_GRAPH_ENABLED=true` adds the archive's like.js,
follower.js and following.js to the same delivery, as one row per edge and
upload in `account_likes` and `account_follows`. Liked tweets are written as
content-free `liked_tweet_versions` tombstones, mirroring the PostgreSQL
`liked_tweets` upsert. Edges are written only while the owner is unblocked and
the upload is still a completed upload of that account, read under the owner's
policy lock; a delayed retry of a deleted upload therefore writes no edges.

`delete_user_archive`, `delete_single_archive` and `tombstone_policy_account`
queue a content-free request in `private.archive_clickhouse_graph_purge` in the
same transaction as their PostgreSQL delete, without waiting for any lock.
Each run drains due requests: it reads the account's uploads and block state in
a short transaction holding the owner's policy lock (ordering it after any
delivery in progress), releases the lock, physically deletes the matching
ClickHouse rows, verifies that none remain, and only then marks the request
and any identical earlier-queued requests completed:

- a single-archive delete removes that upload's rows only, so edges a retained
  upload also contains stay visible (PostgreSQL drops them because it keeps one
  upload per edge);
- deleting every archive removes all the account's rows except those from an
  upload created after the deletion;
- an opt-out removes every row for the account and tombstones liked-tweet text
  it authored.

Plans are computed from PostgreSQL state when the request runs (remaining
uploads, current block state, and the upload-ID sequence high-water mark), so
replaying an old request is always safe: a re-upload after the deletion, or
after an opt-in, keeps its rows. Monitoring reads the backlog through
`private.community_archive_monitoring_graph_purge()`.

`delete_own_tweets` queues requests with `purge_scope = 'tweets'` (at most 100
tweet IDs each, recorded in `private.member_tweet_deletions`). These run on
every pass, whether or not the likes/follows flag is enabled: the processor
writes a content-free tombstone version (same `account_id` and `created_at`,
a later `observed_at`) to `tweet_content_versions`,
`tweet_engagement_observations` and `tweet_analytics_versions` for each listed
tweet that the account still owns and has not tombstoned, then checks that no
such tweet remains live. Tweets owned by another account are never touched:
before the tombstone and the scraper-attribution delete, with the hold flag on
or off, the request is narrowed to tweets no other account is seen as the
author of (`tweetsWithoutOtherAuthors`: content or analytics rows of another
account, or a liked copy naming another author). This matters when member A's
upload carried a tweet of member B's and A's row is its newest version: A's
deletion must not tombstone it, because `tweet_current` ranks any tombstone
first and B's tweet would stop being served. A request with no owned tweet
completes without action (`not_owned=` in the log).
The processor's ClickHouse user needs SELECT and INSERT on those three tables.

A deleted tweet is never written again by a later upload (re-ingestion
guard). Under the owner's policy lock, every writer of archive tweets reads
the owner's deletion set once per upload with
`public.policy_deleted_tweet_ids_for_account(account_id)` and drops those
tweets, with every row derived from them, before writing: the direct
ClickHouse delivery, the canonical queue batch (shadow and queue-first), and,
while corpus writes are on, the PostgreSQL corpus insert. Only the owner's own
records count; another account's record for the same tweet ID does not. If the
lookup fails, nothing is written for that upload: the ClickHouse delivery stays
pending (`member_tweet_deletions_unavailable`) and is retried on the next pass,
the canonical shadow stays pending, a queue-first upload returns to
`ready_for_commit`, and the PostgreSQL corpus transaction rolls back and the
upload is marked failed, as any other policy-check failure there is.

**Rollout gate: the guard needs migration
`20261204170000_policy_deleted_tweet_ids_for_account`, which needs
`20261204150000_corpus_free_consent_functions`.** A processor that runs
without the function leaves every ClickHouse delivery pending (safe, retried)
and, with corpus writes on, fails every new upload. The gate below requires the
processor before `20261204150000`, so when both ship in one release: pause the
processor cron, deploy the release, apply both migrations, then resume the
cron. If the guard ships as its own later release, apply both migrations before
deploying it.

Each run reads graph requests (opt-outs and archive deletions, at most
`ARCHIVE_CLICKHOUSE_GRAPH_PURGE_BATCH`, default 20) and tweet requests (at most
`ARCHIVE_CLICKHOUSE_TWEET_PURGE_BATCH`, default 10) as two separately limited
lists, graph first, so a backlog of tweet deletions cannot delay an opt-out.
A failing tweet request backs off (5 minutes, doubling, capped at 6 hours) and
after 10 attempts, about a day, stops in `purge_state = 'failed'` with its
`last_error_code`. Failed rows stay counted by
`private.community_archive_monitoring_graph_purge()`, so the purge-age alert
keeps firing until an operator fixes the cause and requeues them
(`UPDATE ... SET purge_state = 'pending', attempt_count = 0, next_attempt_at = now()`).

**Hard rollout gate: deploy this release before the migration
`20261204150000_corpus_free_consent_functions`.** If the migration is applied
first, the old processor reads every due `tweets` row in its single queue,
fails it with `invalid_graph_purge_request` (it knows only the account and
archive_upload scopes), and reschedules it 5 minutes later, forever. That is
not a tight loop, but those rows keep sorting ahead of newer requests in the
old release's shared 20-row batch, so 20 or more of them (about 2,000 deleted
tweets) starve opt-out likes/follows purges indefinitely.

Scraper attribution (tweet ID to scraper ID in
`community_archive_private.tweet_scraper_attribution`, control-panel
`ops/clickhouse-tweet-attribution`) is purged in the same handlers when
`ARCHIVE_SCRAPER_ATTRIBUTION_PURGE_ENABLED=true` (default off):

| Purge | Attribution rows deleted |
|---|---|
| `tweets` (`delete_own_tweets`, `operator_backfill`) | the listed tweets whose author in `community_archive.tweet_analytics_versions` is the requesting account |
| `account` with reason `policy_tombstone` (opt-out or block) | every tweet the account authored there, and every row the account captured as a scraper (`scraper_user_id` = the account id) |
| `delete_user_archive`, `delete_single_archive` | none |

The attribution writer (firehose persistence worker) spools rows in KeyDB
while ClickHouse is slow, and a delete cannot reach the spool. So every
attribution purge runs in this order (control-panel README "Removal"):

1. Write purge markers to
   `community_archive_private.tweet_scraper_attribution_purges`, always, even
   when no attribution row matches yet: `('account', id)` and
   `('scraper', id)` for an opt-out; one `('tweet', id)` per requested tweet
   the requesting account authored in `tweet_analytics_versions` for a tweet
   purge. The worker re-reads markers every 30 seconds and drops live or
   spooled rows they cover.
2. Wait 90 seconds (`ATTRIBUTION_MARKER_WAIT_MS`).
3. Per case: count; if anything matches, one
   `ALTER TABLE ... DELETE ... SETTINGS mutations_sync = 2`; count again,
   which must be 0.

The wait is once per run, not per request: after reading the due purge
requests, the processor writes the markers for every request in the batch,
waits once, then runs each request's purge (tweets or likes/follows first,
then the attribution delete, then completion). A run with attribution work
therefore takes about 90 seconds longer. Nothing is held during the wait:
the due rows were read in autocommit, each request takes its policy lock in
its own short transaction afterwards, and the purge phase runs before any
upload is claimed, so no commit lease (`ARCHIVE_COMMIT_LEASE_SECONDS`,
default 900, renewed by the heartbeat) is open. Production runs the processor
from root cron every 10 minutes (`*/10`, `docker compose ... run --rm
process-archive`) with no lock or timeout around it; the 90 seconds fit well
inside that interval, and an overlapping run would only repeat idempotent
purges (markers, counts and deletes). A request whose marker insert failed
is not deleted and stays pending; a request the batch did not prepare (for
example a direct call) writes its own markers and waits on its own.

Any failure keeps the request pending: tweet requests then back off and stop
`failed` as above; account requests retry every 5 minutes. Error codes are
content-free: `attribution_purge_unconfigured` (flag on, credentials
missing), `attribution_database_missing`, `attribution_table_missing`,
`attribution_access_denied`, `attribution_authentication_failed` (purger user
missing), `attribution_marker_insert_failed` (any other marker insert
failure), `attribution_purge_incomplete`, `attribution_purge_unreachable`,
`attribution_purge_http_<status>`.

Credentials are the purger's own, never `CLICKHOUSE_USER`:

| Variable | Value |
|---|---|
| `ARCHIVE_SCRAPER_ATTRIBUTION_PURGE_ENABLED` | `true` to enable; anything else is off |
| `ATTRIBUTION_PURGE_CLICKHOUSE_URL` | ClickHouse HTTP endpoint (loopback on the host) |
| `ATTRIBUTION_PURGE_CLICKHOUSE_USER` | `ca_attribution_purger` |
| `ATTRIBUTION_PURGE_CLICKHOUSE_PASSWORD` | written by the control-panel `apply.sh` |

`apply.sh` writes the three `ATTRIBUTION_PURGE_CLICKHOUSE_*` values to
`/etc/community-archive-tweet-attribution/purger.env` on prod-firehose. Add
that file as a second `env_file` of the `process-archive` service in the
host's compose override, and set the flag in the processor's `.env` only
after the control-panel rollout step that creates the private database
(its README, rollout step 9). The purger also reads
`CLICKHOUSE_DATABASE` (default `community_archive`) to find
`tweet_analytics_versions`.

#### Deleted-tweet private hold

`tombstoneTweets` stops a deleted tweet being served from the version tables,
but older content-bearing versions, liked-tweet copies, banger rankings and
the derived copies keep the text. With `ARCHIVE_TWEET_HOLD_ENABLED=true`
(default off) the processor runs the control panel's hold
(`ops/clickhouse-deleted-tweet-hold`, README "Processor contract" and "Why
the hold comes first") as `ca_tweet_hold_mover`, in three phases:

0. **Hold**, per `tweets` request, before `tombstoneTweets` or any other
   tombstone or blank is written: `a_ownership`, the five `b_copy_*` steps,
   `c_unheld`. Inserts only; seconds; safe to rerun (the copies skip held
   rows). It must come first: `tweet_analytics_versions` and
   `liked_tweet_versions` are `ReplacingMergeTree` keyed without the
   version, so once a tombstone shares the live row's key, any merge can
   discard the live row before a later copy sees it.
1. **Unserve**, per `tweets` request, right after its tombstones and the
   scraper-attribution delete: `a_ownership`, `a_not_tombstoned`,
   `u_liked_tombstone`, `u_bangers_blank`, `s_served`. Inserts only; seconds.
   When `s_served` is clean the request moves to `purge_state = 'unserved'`
   (`unserved_at` set, `attempt_count` back to 0): nothing is served any
   more, which is what the member asked for, and the settings page already
   hides the tweets through `private.member_tweet_deletions`.
2. **Purge**, at most once per UTC day, from `ARCHIVE_TWEET_HOLD_PURGE_HOUR_UTC`
   (default 3, clear of the 05:30 backup and the 07:00 export), over every
   request unserved at least 15 minutes earlier (up to
   `ARCHIVE_TWEET_HOLD_PURGE_BATCH` requests, default 50): `p_preflight`,
   the `a_` reports, `b_` copies into the hold (anything that appeared since
   the hold phase), `c_unheld`, the `d_` deletes with `p_preflight` before
   each, the `r_` rebuilds, `e_remaining`. Requests complete only after
   `e_remaining` is clean. One request's problem does not hold back the
   others (see "Purge isolation").

**Hold failure rule** (unserving comes first). If a hold step errors or
`c_unheld` is non-zero, the processor retries the hold up to three times in
that pass (5 s apart). Still incomplete: nothing is tombstoned yet, the request
stays `pending` without a counted attempt (`last_error_code`
`tweet_hold_copy_incomplete` or the HTTP code; `next_attempt_at = now()`), and
the next pass tries again. Once 10 minutes have passed since the request was
first picked up (`hold_started_at`), it is tombstoned and unserved anyway and
flagged `hold_state = 'incomplete'`, with `hold_unheld` naming the tables
`c_unheld` last reported, or `error` if it never answered; the log line is an
error (`Deleted-tweet hold incomplete after 10 minutes`). A restore of that
request may then be partial. The daily purge still re-holds whatever
survives. With the cron every 10 minutes the second pass is the one past the
deadline, so the hold delays unserving by at most one pass, the same bound as
the `tweet_latest` refresher. If ClickHouse is down, `tombstoneTweets` fails
too, so the hold adds no delay beyond the outage. A request whose hold
passed (`hold_state = 'held'`) or was given up is not held again on retries.

All holds of one processor pass share a 120-second budget
(`TWEET_HOLD_PASS_BUDGET_MS`), every request and retry together, and each hold
run is cut off at what is left of it. A slow but not failing ClickHouse
therefore keeps the container lock for about two minutes per pass, not
3 x 300 s per request. Requests the budget did not reach stay `pending` with
`tweet_hold_pass_budget_exhausted` (no attempt counted) and go first next
pass, or past their 10 minutes are tombstoned as `hold_incomplete`.

The statements are `deleted_tweet_hold_move.sql`, a verbatim copy of the
control panel's `move.sql`. The processor derives both phases, each step's
kind and the number of rows each check must return from the file (step-name
prefixes: `a_` report, `u_`/`b_`/`r_` insert, `s_`/`c_`/`e_` check, `p_`
preflight, `d_` `ALTER ... DELETE`) and refuses a file whose shape it cannot
run safely (`tweet_hold_contract_mismatch`). Its byte identity is checked on
every default test run: `deleted_tweet_hold_move.sql.sha256` records the
sha256 of the control panel's `ops/clickhouse-deleted-tweet-hold/move.sql` at
the contract commit (`<sha256>  <path>@<commit>`), and the test fails if the
vendored file hashes differently. To take a contract change, copy the new
`move.sql` over the vendored file, write its `shasum -a 256` and the new
commit into the `.sha256` file, and run the tests, optionally with
`TWEET_HOLD_CONTRACT_MOVE_SQL=<control-panel>/ops/clickhouse-deleted-tweet-hold/move.sql`
to compare against the checkout directly.

Ownership: the processor passes the hold, the tombstone, the attribution
delete and the unserve and purge phases only tweets no other account is seen
as the author of (`tweetsWithoutOtherAuthors`, above), and `move.sql` decides
ownership again in SQL. A request whose tweets are all not owned or absent
completes at once without action, never a retry loop.

Order within a run, after the likes/follows (opt-out) purges, which keep
their own batch limit and never wait for the hold:

1. Scraper-attribution markers for the batch, one 90-second wait (above).
2. Each due `tweets` request: ownership, hold, tombstone, attribution
   delete, unserve steps.
3. The daily purge, if due today and not yet started today.

All before any upload is claimed. No PostgreSQL transaction, lock or lease is
held while ClickHouse works: every state change is its own autocommit
statement, and the day is claimed with an autocommit
`INSERT ... ON CONFLICT DO NOTHING` into `private.archive_tweet_hold_purge_run`
before the purge starts, so the 10-minute cron runs it once even when it
fails or crashes (every step is idempotent; the next day's purge resumes).
The container run lock (`process_archive.lock`) keeps cron runs from
overlapping while a purge takes several minutes.

Mutations: before every `d_` step `p_preflight` must report no unfinished
mutation on the eight tables (polled every 30 s within the budget). A `d_`
step whose HTTP request times out or drops is never re-sent: the processor
polls `p_preflight` until the server has finished it, then reruns the purge
from the start (up to two reruns). A purge is bounded by
`ARCHIVE_TWEET_HOLD_MAX_SECONDS` (default 1800) in total; `d_` steps send
`max_execution_time=1800` with a 1,900 s client timeout, other steps 600 s.

Purge isolation. Each `ALTER ... DELETE` rewrites every part it touches, so
the due requests share one batch of `d_` steps, but a failure is charged only
to the request that caused it:

1. `p_preflight` once. A busy or short server (`mutation_pending`,
   `mutation_failing`, `low_disk`) or an unreachable one skips the whole day;
   nobody is charged.
2. Per request, the purge's non-mutating prefix (`a_` reports, `b_` copies,
   `c_unheld`) on its own pairs. A request failing it (for example
   `tweet_hold_ownership_changed` or `tweet_hold_copy_incomplete`) is charged
   one attempt and left out of today's batch; a live pair sends it back to
   `pending`. The rest go on the same day.
3. One purge over the remaining requests. If it fails before any `d_` step
   was issued, step 2 runs again to find the request at fault, which is
   charged and left out, and the purge runs once more without it; if no
   request is at fault, the day ends uncharged. A failure inside a `d_` step
   is the server's: the day ends uncharged. A failure after the deletes
   (`r_` or `e_remaining`) is settled per request with the non-mutating tail
   (reports, `r_` rebuilds, `e_remaining`): those that pass complete, the
   others are charged.

Worst case per day: one batch reaches the `d_` steps (the second batch runs
only when the first issued none), and the mover reruns that batch at most
twice, only after a `d_` HTTP request timed out. So each `d_` step is issued
at most three times a day, normally once, however many requests fail. Server
and connection codes (unreachable, timeout, time budget, setup errors,
contract mismatch) never count an attempt.

Request states and retries:

| Outcome | Request |
|---|---|
| hold incomplete, under 10 minutes since first pick-up | stays `pending`, not tombstoned, no attempt counted, due again next pass |
| hold incomplete for 10 minutes | tombstoned and unserved anyway; `hold_state = 'incomplete'`, `hold_unheld` = tables or `error` |
| unserve passed, something owned | `unserved`, waits for the purge |
| nothing owned (not owned or absent) | `completed` |
| unserve failed (`tweet_hold_not_tombstoned`, `tweet_hold_still_served`, HTTP, missing credentials) | stays `pending`, existing backoff and `failed` cap |
| purge skipped: `tweet_hold_mutation_pending`, `tweet_hold_low_disk`, `tweet_hold_mutation_failing` | stays `unserved`, no attempt counted; `mutation_failing` needs the operator (`KILL MUTATION`) |
| purge stopped by the server (unreachable, timeout, budget, a `d_` step failing, setup errors) | stays `unserved`, no attempt counted |
| this request's own check failed (`tweet_hold_copy_incomplete`, `tweet_hold_ownership_changed`, `tweet_hold_purge_incomplete`, HTTP 4xx/5xx on its steps) | stays `unserved`, one attempt counted; `failed` at the cap (10 daily purges); the other requests purge that day |
| a tweet is live again at purge (`tweet_hold_not_tombstoned`) | back to `pending`; the next run tombstones and unserves it |
| purge passed | `completed` |

Monitoring: `private.community_archive_monitoring_graph_purge()` still
counts only `pending` and `failed`, so its age alert now measures time to
unserve and is unaffected by the daily wait. Requests waiting on the purge
are in `private.community_archive_monitoring_tweet_hold_purge()`
(`awaiting_purge_requests`, `oldest_unserved_age_seconds`,
`max_purge_attempts`, `last_purge_started_age_seconds`,
`hold_incomplete_requests`, `failed_requests`, in that order: the control
panel's exporter query selects them by name, and a pgTAP test pins the list);
alert on `failed_requests` above zero (a request at the attempt cap needs the
operator), on `oldest_unserved_age_seconds` above two
days (172,800 s), which a skipped or failing purge reaches and a normal day
never does, and on any increase of `hold_incomplete_requests` (it counts
every request ever tombstoned without a complete hold, so it only grows). The exporter and alert
live in the control panel and are not wired yet.

Restore. Before the control panel copies held rows back
(`ops/clickhouse-deleted-tweet-hold`, README "Restore"), the operator must
first run, as the database owner or `service_role`:

```sql
SELECT * FROM private.restore_member_tweet_deletion('<account_id>', ARRAY['<tweet_id>', ...]);
-- returns (restore_id bigint, deletions_removed integer,
--          requests_closed bigint[], requests_narrowed bigint[])
```

Otherwise a request still waiting for its purge sees the restored tweet live,
goes back to `pending` and tombstones it again, and every writer that reads
`private.member_tweet_deletions` keeps turning new captures into tombstones.
In one transaction, under the same per-account advisory lock as
`delete_own_tweets`, the function removes the (account, tweet) deletion
records, closes each non-completed `tweets` purge request of the account that
names only these tweets (`completed`, `last_error_code =
'restored_by_operator'`), narrows each that also names others to those others
(they still purge), and writes a content-free row to
`private.member_tweet_restore_log` (who, role, when, ids, what changed).
`anon` and `authenticated` cannot execute it; nothing in the API can read the
log. A request already `completed` is untouched: its tweets were purged and
can only come back from the hold. Running it twice is harmless and returns
zeros.

Error codes, all content-free (response bodies are never logged):
`tweet_hold_unconfigured` (flag on, credentials missing),
`tweet_hold_setting_invalid`, `tweet_hold_contract_mismatch`,
`tweet_hold_not_tombstoned`, `tweet_hold_still_served` (`s_`),
`tweet_hold_copy_incomplete` (`c_`), `tweet_hold_purge_incomplete` (`e_`),
`tweet_hold_mutation_pending`, `tweet_hold_low_disk`,
`tweet_hold_mutation_failing`, `tweet_hold_ownership_changed`,
`tweet_hold_unexpected_output`, `tweet_hold_time_budget_exceeded`,
`tweet_hold_timeout`, `tweet_hold_unreachable`,
`tweet_hold_database_missing`, `tweet_hold_table_missing`,
`tweet_hold_access_denied`, `tweet_hold_authentication_failed`,
`clickhouse_http_<status>`. Not-owned pairs are logged as counts
(`not_owned_pairs=`), not as a code, since they complete.

With the flag off, purges run exactly as before; `tombstoneTweets` then also
blanks liked-tweet copies attributed to the requester (the same row
`u_liked_tombstone` writes), so liked text stops serving even without the
hold. With the flag on that is left to `u_liked_tombstone`.

| Variable | Value |
|---|---|
| `ARCHIVE_TWEET_HOLD_ENABLED` | `true` to enable; anything else is off |
| `TWEET_HOLD_CLICKHOUSE_URL` | ClickHouse HTTP endpoint (loopback on the host) |
| `TWEET_HOLD_CLICKHOUSE_USER` | `ca_tweet_hold_mover` |
| `TWEET_HOLD_CLICKHOUSE_PASSWORD` | written by the control-panel `apply.sh` |
| `ARCHIVE_TWEET_HOLD_PURGE_HOUR_UTC` | optional, 0-23, default 3 |
| `ARCHIVE_TWEET_HOLD_PURGE_BATCH` | optional, requests per purge, 1-100, default 50 |
| `ARCHIVE_TWEET_HOLD_MAX_SECONDS` | optional, purge budget, default 1800 |

Rollout:

1. Database: migration `20261204200000_tweet_purge_unserved_state`
   (`unserved` state, `unserved_at`, the hold columns `hold_started_at`,
   `hold_state`, `hold_unheld`, `private.archive_tweet_hold_purge_run`, the
   monitoring function). Additive; nothing writes the new state until
   the flag is on.
2. Control panel: `ops/clickhouse-deleted-tweet-hold/apply.sh` and its
   `verify.sh`. It writes the three `TWEET_HOLD_CLICKHOUSE_*` values to
   `/etc/community-archive-deleted-tweet-hold/mover.env` on prod-firehose.
3. Add that file as another `env_file` of `process-archive` in
   `ca-archive-canonical.compose.yml` (next to the attribution purger's), and
   deploy this release with the flag still off.
4. Set `ARCHIVE_TWEET_HOLD_ENABLED=true`. Test with a disposable account's
   tweet and with a request naming another account's tweet: the first is
   held (`hold_state = 'held'`) and `unserved` within one run (`s_served`
   clean), the second `completed`
   without action. After the next 03:00 UTC purge the first is `completed`,
   the log shows `held_pairs=`, and the control panel's `verify.sh` passes.
5. Deletions completed before the flag was on are moved by the control
   panel's rollout step 5 (`operator_backfill` requests through this same
   path).
6. Control panel: export `community_archive_monitoring_tweet_hold_purge()`
   and add the "unserved over two days" and "hold_incomplete increased"
   alerts.

Turning the flag off again leaves `unserved` requests waiting (nothing serves
them; they drain when it is back on) and held content in the hold (it still
expires).

Scratch test (never production): start `clickhouse/clickhouse-server:26.6.1.1193`,
apply the control panel's `scratch-schema.sql`, the
`ops/clickhouse-tweet-current` access and capture views, then `schema.sql`,
`access.sql` and `views.sql` as `scratch-test.sh` does; apply the migrations
to a local Supabase; then:

```bash
TWEET_HOLD_TEST_URL=http://127.0.0.1:<port> \
TWEET_HOLD_TEST_ADMIN_USER=<admin> TWEET_HOLD_TEST_ADMIN_PASSWORD=<...> \
TWEET_HOLD_TEST_MOVER_PASSWORD=<ca_tweet_hold_mover password> \
ARCHIVE_LEASE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
  npx tsx --test archive_tweet_hold.test.ts
```

The flag fails closed: when enabled, a missing likes/follows schema makes the
whole ClickHouse sink unavailable for that run, so no delivery is marked done
without its edges. Requests accumulate while the flag is off and drain once it
is on. Turning it off after enabling it leaves a gap for uploads processed in
between; close it with the control-panel backfill's `--min-upload-id`.

To compare ClickHouse with the raw archives, run inside the worker image. Skip
the entrypoint so the read-only check does not hold the worker's run lock:

```bash
docker compose run --rm --no-deps --entrypoint "" process-archive \
  npm run verify:archive-graph -- --sample 5
```

It downloads each selected account's retained archives and prints counts only
(`--account-ids a,b` selects accounts explicitly).

### PostgreSQL corpus writes

The tweet corpus is served from ClickHouse, and the ClickHouse delivery
re-reads the archive file from Storage, so it does not need the PostgreSQL
corpus rows. `ARCHIVE_POSTGRES_CORPUS_WRITES_ENABLED=false` stops the worker
from writing or reading them. Unset or `true` keeps today's behaviour; any
other value stops the run with a configuration error.

With the flag `false`, each upload still:

- takes the owner's policy lock and checks `policy_account_is_blocked` before
  writing anything;
- upserts `all_account` and `all_profile` with the same values as before
  (`num_tweets`, `num_following`, `num_followers` and `num_likes` are the
  lengths of the archive's `tweets`, `following`, `follower` and `like`
  sections, as they always were); a blocked owner still gets the
  content-free `policy_tombstone` account row;
- queues `private.archive_clickhouse_delivery` with every tweet ID, moves
  `archive_upload` through `committing` to `completed`, and delivers to
  ClickHouse (tweets, mentions, URLs, media, quotes, retweets, likes and
  follows).

It no longer writes `tweets`, `mentioned_users`, `user_mentions`, `tweet_urls`,
`tweet_media`, `quote_tweets`, `retweets`, `liked_tweets`, `likes`,
`followers` or `following`, the blocked owner's content-free tweet
tombstones, or the quote/retweet target placeholders (and their
`policy_unknown:` / `policy_tombstone` parent `all_account` rows). It skips
the `public.tweets` lookups for those placeholders, the end-of-run
`public.retweets` target backfill, and the `public.tweets` join that policy
resolution uses to find a quote or retweet target's author. Instead, the
target author's account ID is read from ClickHouse
`community_archive.tweet_content_versions` (tweet ID → `account_id`, in chunks
of 1,000 point lookups) and goes through the same `policy_account_is_blocked`
check, so a blocked account that has changed its handle is still caught. A
failed lookup fails closed like a failed policy query: the ClickHouse delivery
stays pending and a queue-first upload stays `ready_for_commit`. The worker's
ClickHouse user therefore needs `SELECT (tweet_id, account_id, observed_at)` on
`tweet_content_versions`; with the flag `false` the startup readiness check
runs one lookup and logs `clickhouse_tweet_author_lookup_failed` if it cannot.

Because ClickHouse is then the only store for an upload's corpus, the worker
refuses to start with the flag `false` unless `ARCHIVE_CLICKHOUSE_SINK_ENABLED`
and `ARCHIVE_CLICKHOUSE_GRAPH_ENABLED` are both `true`; uploads stay
`ready_for_commit` until the configuration is fixed. A ClickHouse outage
during a run behaves as before: the upload completes, the delivery stays
pending, and a later run reloads the archive from Storage.

Set the flag per release, in the Compose overlay of the release directory the
cron points at (`ca-archive-canonical.compose.yml` next to the release's
`services/process_archive/docker-compose.yml`), the same way
`ARCHIVE_CLICKHOUSE_GRAPH_ENABLED` is set. Do not set it in a shared `.env`:
then switching releases does not switch the flag. To roll back, repoint the
cron to the previous release directory. Uploads processed while the flag was
`false` have no PostgreSQL corpus rows; replay them from Storage only if the
PostgreSQL corpus is still needed.

Rollout: release with the flag `false` in a staging release first and run one
upload end to end (`archive_upload` reaches `completed`, the
`archive_clickhouse_delivery` row is `delivered`, likes and follows are in
ClickHouse, no new rows in the corpus tables). Then repoint the production
cron and check the next production upload the same way. The flag needs no
database migration.

Repeat with an account present only in `tes.blocked_scraping_users`. Also verify
an allowed outer tweet keeps its quote/retweet relationship to a blocked target
tombstone, while a blocked outer tweet does not remove an independently allowed
embedded tweet already in the database. Keep the previous worker image only as
an incident artifact; after this privacy gate is active, rollback means pausing
ingestion rather than restarting a policy-unaware writer.

Then clear only the test account's explicit opt-out and opt it in. Confirm its
`explicit_optout` block-source row disappears while an independent `admin`
block-source row, when present, remains. Re-run the archive and verify the
existing policy tombstones are hydrated in place (`is_tombstone = false`) with
their text and child rows restored from the authorized upload.

**Expected output in `logs/execution.log`:**
```
[2024-01-15 14:30:01] Starting process-archive execution
[2024-01-15 14:30:01] Command: npm run start
[2024-01-15 14:30:01] Environment: NODE_ENV=production
[2024-01-15 14:30:01] Memory limit: 2000MB
[2024-01-15 14:30:01] Use COPY optimization: true
[2024-01-15 14:30:01] Batch size: 1000
[2024-01-15 14:35:23] ✅ Process completed successfully in 322s
[2024-01-15 14:35:23] ---
```

## Step 5: Setup Cronjob

### Test Cronjob Script

```bash
# Test the cronjob script manually
./cronjob-run.sh

# Check all log files were created
ls -la logs/
# Should show: cron.log, execution.log, process_archive.log
```

### Add to Crontab

```bash
# Edit crontab
crontab -e

# Add your cronjob (example: daily at 2 AM)
0 2 * * * cd /home/user/services/process_archive && ./cronjob-run.sh

# Or hourly
0 * * * * cd /home/user/services/process_archive && ./cronjob-run.sh

# Or every 6 hours
0 */6 * * * cd /home/user/services/process_archive && ./cronjob-run.sh
```

### Verify Crontab

```bash
# List current crontabs
crontab -l

# Check cron service is running
sudo systemctl status cron
```

## Step 6: Monitoring Setup

### Create Log Rotation

```bash
# Create logrotate config
sudo nano /etc/logrotate.d/process-archive
```

**Add this content:**
```
/home/user/services/process_archive/logs/*.log {
    daily
    rotate 30
    compress
    missingok
    notifempty
    create 644 user user
    postrotate
        # Optional: restart any services if needed
    endscript
}
```

### Setup Log Monitoring

```bash
# Create monitoring script
nano monitor-logs.sh
```

**Add this content:**
```bash
#!/bin/bash
LOG_DIR="/home/user/services/process_archive/logs"

echo "=== Process Archive Service Status ==="
echo "Last execution: $(tail -n 1 $LOG_DIR/execution.log | cut -d']' -f1 | tr -d '[')"
echo ""

echo "=== Recent Executions ==="
tail -n 10 $LOG_DIR/execution.log

echo ""
echo "=== Recent Errors ==="
grep -i error $LOG_DIR/process_archive.log | tail -n 5

echo ""
echo "=== Disk Usage ==="
du -sh $LOG_DIR/*
```

```bash
chmod +x monitor-logs.sh
```

## Step 7: Testing & Validation

### Manual Testing

```bash
# 1. Test direct run
./docker-run.sh

# 2. Test cronjob script
./cronjob-run.sh

# 3. Check all logs are created
ls -la logs/

# 4. Verify log content
tail logs/execution.log
tail logs/cron.log
tail logs/process_archive.log
```

### Simulate Cronjob

```bash
# Run as if from cron (minimal environment)
env -i HOME="$HOME" PATH="/usr/bin:/bin" bash -c "cd $(pwd) && ./cronjob-run.sh"
```

### Database Connection Test

```bash
# Test database connection
docker run --rm --env-file=.env process-archive node -e "
const postgres = require('postgres');
const sql = postgres(process.env.POSTGRES_CONNECTION_STRING);
sql\`SELECT 1 as test\`.then(result => {
  console.log('✅ Database connected:', result);
  process.exit(0);
}).catch(error => {
  console.error('❌ Database error:', error.message);
  process.exit(1);
});
"
```

## Step 8: Production Optimizations

### System Resources

```bash
# Check available resources
free -h
df -h
docker system df
```

### Docker Cleanup (Setup Auto-cleanup)

```bash
# Create cleanup script
nano docker-cleanup.sh
```

**Add this content:**
```bash
#!/bin/bash
# Clean up Docker resources weekly

echo "Cleaning up Docker resources..."
docker system prune -f
docker image prune -f
docker volume prune -f

echo "Docker cleanup completed"
```

```bash
chmod +x docker-cleanup.sh

# Add to crontab (weekly cleanup)
echo "0 3 * * 0 cd /home/user/services/process_archive && ./docker-cleanup.sh" | crontab -
```

### Security Hardening

```bash
# Secure the directory
chmod 750 /home/user/services/process_archive

# Secure log files
chmod 640 logs/*.log

# Secure environment file
chmod 600 .env
```

## Step 9: Monitoring & Alerts

### Simple Email Alerts (Optional)

```bash
# Install mail utility
sudo apt install mailutils -y

# Create alert script
nano alert-on-failure.sh
```

**Add this content:**
```bash
#!/bin/bash
LOG_FILE="logs/execution.log"
LAST_LINE=$(tail -n 1 "$LOG_FILE")

if echo "$LAST_LINE" | grep -q "❌"; then
    echo "Process archive failed: $LAST_LINE" | mail -s "Process Archive Failed" your-email@example.com
fi
```

### Update Cronjob with Alerts

```bash
# Edit crontab
crontab -e

# Update to include alert
0 2 * * * cd /home/user/services/process_archive && ./cronjob-run.sh && ./alert-on-failure.sh
```

## Step 10: Backup Strategy

### Backup Logs

```bash
# Create backup script
nano backup-logs.sh
```

**Add this content:**
```bash
#!/bin/bash
BACKUP_DIR="/home/user/backups/process-archive"
SOURCE_DIR="/home/user/services/process_archive/logs"

mkdir -p "$BACKUP_DIR"
tar -czf "$BACKUP_DIR/logs-$(date +%Y%m%d).tar.gz" -C "$SOURCE_DIR" .

# Keep only last 30 days of backups
find "$BACKUP_DIR" -name "logs-*.tar.gz" -mtime +30 -delete
```

## Troubleshooting

### Common Issues

1. **Build context errors (COPY ../../src fails)**
   ```bash
   # Make sure you're building from the correct context
   cd services/process_archive
   ./docker-build.sh

   # Or manually:
   cd ../../
   docker build -f services/process_archive/Dockerfile -t process-archive .
   ```

2. **Permission denied on scripts**
   ```bash
   chmod +x *.sh
   ```

3. **Docker permission denied**
   ```bash
   sudo usermod -aG docker $USER
   # Logout and login again
   ```


5. **Environment variables not loaded**
   ```bash
   # Check .env file exists and has correct permissions
   ls -la .env
   cat .env | head -5
   ```

4. **Database connection fails**
   ```bash
   # Test connection string format
   echo $POSTGRES_CONNECTION_STRING
   # Should be: postgresql://postgres:password@db.project.supabase.co:5432/postgres
   ```

5. **Docker Compose command not found**
   ```bash
   # Check if Docker Compose plugin is installed
   docker compose version
   
   # Install if missing
   sudo apt update
   sudo apt install docker-compose-plugin -y
   ```

6. **Cron job not running**
   ```bash
   # Check cron service
   sudo systemctl status cron
   
   # Check cron logs
   sudo tail -f /var/log/cron.log
   ```

### Log Analysis

```bash
# Check for errors
grep -i error logs/*.log

# Check execution times
grep "completed successfully" logs/execution.log

# Check memory usage
grep "Memory" logs/process_archive.log

# Monitor real-time
tail -f logs/*.log
```

## Maintenance

### Regular Tasks

1. **Weekly**: Check logs and clean up old containers
2. **Monthly**: Update Docker images and system packages
3. **Quarterly**: Review and optimize performance settings

### Update Deployment

```bash
# Pull latest changes
git pull origin main

# Rebuild image
docker build -t process-archive .

# Test new version
./docker-run.sh
```

## Success Checklist

- [ ] Docker installed and working
- [ ] Code deployed to server
- [ ] Environment variables configured
- [ ] Docker image builds successfully
- [ ] Test run completes successfully
- [ ] Cronjob added and scheduled
- [ ] All three log files are created
- [ ] Database connection verified
- [ ] Log rotation configured
- [ ] Monitoring setup (optional)
- [ ] Backup strategy implemented (optional)

Your process_archive service is now ready for production! 🚀
