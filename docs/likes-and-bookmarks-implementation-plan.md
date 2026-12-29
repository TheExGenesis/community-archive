# Likes and bookmarks implementation plan

**Status** — Proposal, 19 December 2026. The feature, routes, tables and release
steps below are proposed. The observations in [Current inputs](#current-inputs)
describe existing behavior.

Build one signed-in **Saved** page where a member can find a tweet they liked
or bookmarked on X, even if they cannot remember which action they took.
Ship both collections together. A successful first release includes historical
import, ordinary tweet cards, keyword and semantic search, ongoing additions
and removals, visible coverage, and controls to stop sync and delete data.

Start with the [sample data](#sample-data) and the [private production data
contract](#private-production-data-contract). The [delivery sequence](#delivery-sequence)
divides the work across repositories.
Use the [service contracts](#website-and-service-contracts) to coordinate
clients and the [acceptance tests](#acceptance-tests) to decide when to ship.

## Sample data

Open the [synthetic input and expected results](examples/saved-collections.json).
It contains the actual output of the archive worker on invented inputs, a
matching v1 response, proposed private rows, an example card batch and the
expected results for each tab. Load it locally without a production connection.
Do not send these IDs to X or CA. Use the separate measurements below to
check whether development data represents real coverage.

### Observed coverage on 19 December 2026

| Sample | What we measured | Result |
| --- | --- | --- |
| One member's full production likes history | 16 pages from CA v1, 500 rows per page at most | 7,767 distinct IDs. All 7,767 had null author and text fields. |
| Same 7,767 IDs against the December 17 Parquet file | Match on the original string tweet ID | 1,457 matches (18.76%). The remaining 6,310 have no row in that file. |
| First 100 IDs in descending tweet ID order, checked against **both** sources | Production v1 tweet lookup and December 17 Parquet | 19 in both, 46 only in production, zero only in Parquet, 35 in neither. Of 65 production matches, 15 included media and 26 had a quote ID. |
| Second member's first 100 IDs | Check nullable fields and hydrate by ID | 54 had like text and a matching tweet, 26 had only a matching tweet, 20 had neither. |
| Historical CSV, September 2024 | Distinct valid owner and target pairs across 19 other accounts against December 17 Parquet | 498,631 of 1,538,942 matched (32.4%). Use for load testing only under appropriate data controls. |
| Bookmarks | No verified historical feed from CA | Use synthetic cases until an opted-in Stream capture establishes the real source format. Coverage is unknown. |

**Use the same 100-ID comparison for the first production parity test.**
Local-only development would have missed 46 usable records in that batch.
The reason for the difference is unverified. Check snapshot watermarks,
membership scope and source inclusion with the gateway operator. Full-history
production hydration and vector coverage are still unmeasured. Never estimate
them by multiplying the first page's match rate by the total.

### Worked example for two owners

Use the following rows as a test oracle. Owner `111` has two uploads. The
worker removes a duplicate `501` within upload `9`. Both uploads include
`502`. Owner `222` provides a cross-account isolation test.

| Tweet | Archive likes by upload | Proposed private change | Expected result for owner 111 |
| --- | --- | --- | --- |
| 501 | 9 | None | Like, full card and vector |
| 502 | 9 and 10 | Observed bookmark, original date unknown | Both, one card including quote 600, one vector |
| 503 | 9 | Confirmed unlike | Hidden in Saved. Public archive contribution is unchanged. |
| 504 | 9 | None | Liked ID, unavailable. No card or search hit. |
| 506 | None | Confirmed bookmark | Bookmark, photo card and vector |
| 507 | 11 for owner 222 | Owner 222 bookmarked it | Absent from every count, result and candidate set for owner 111 |
| 508 | None | Confirmed like | Like, full card, keyword searchable, vector pending |

For owner `111`, assert **4 likes, 2 bookmarks, 1 overlap, 5 distinct saved
IDs, 4 visible cards and 3 semantic candidates**. The newest cards are
`508, 506, 502, 501`. Under **Recently saved**, the dated group orders
`506, 508` ahead of the unknown-date group `502, 501`. Keyword `trees` returns
`506, 502`. Semantic ranking may reorder `501, 502, 506` but cannot introduce
a fourth ID. Removing the bookmark on `502` keeps its like and clears Both.
Purging upload `9` alone must preserve the like from upload `10`. Run these
two mutations separately from the original fixture.

## Private production data contract

**The website needs owner-to-tweet relationships and a separate canonical
card lookup.** Existing rows cannot tell us when an archive like happened,
supply a bookmark history, or guarantee that a tweet is available. The table
separates contracts we can read in code from services we need to build.

| Boundary | Evidence | Fields the feature consumes |
| --- | --- | --- |
| Existing archive graph in ClickHouse | [Worker writer](../services/process_archive/archive_clickhouse.ts) and [graph verifier](../services/process_archive/verify_archive_graph.ts) inspected locally | `account_id` is the liker. `liked_tweet_id` is the target. `archive_upload_id` identifies a contributing upload. `is_tombstone`, `source`, `event_id` and `observed_at` describe the stored observation. |
| Existing copied text in ClickHouse | Worker writes `liked_tweet_versions` with the same target as `tweet_id` | A new upload sets `author_account_id = null`, `full_text = ''` and `is_tombstone = 1`. This suppresses the **copy**. The corresponding like can still be live and the canonical tweet can still exist. |
| Legacy Supabase tables | [Declarative schema](../supabase/schemas/020_tables.sql) documents `public.likes` and `public.liked_tweets` | Useful for migration archaeology. PostgreSQL corpus writes can be disabled. Do not depend on these tables for complete production reads or fall back to them on gateway failure. |
| Existing website card gateway | [Card contract](../src/lib/clickhouseCorpusReads.ts) and [detail fields](../src/lib/clickhouseTweetPage.ts) | `data.tweets[]` keyed by `tweetId`. Here `accountId` is the **tweet author**. Preserve full text, creation time, identity, counts, URLs, media, reply and conversation IDs, quote ID and nested quote. Missing cards are omitted. |
| New private PostgreSQL state and ClickHouse projection | Proposed. No deployed Saved tables or bookmark feed verified. | Store authoritative state in `private.*` tables accessed only through `service_role`-only `public.*` RPCs (`supabase/config.toml` does not expose `private` to PostgREST), using `{ readSource: 'app', noStore: true }`. Project private additions and removals into isolated private ClickHouse tables (e.g., alongside `tweet_scraper_attribution` in `community_archive_private`) and join to archive likes by owner and target. Never infer bookmarks from `bookmark_count`. |
| New private gateway operation | Proposed. [Current website gateway](../src/lib/clickhouseGateway.ts) has a card reader but no Saved operation. | Serve the effective membership page and distinct counts to the website, inner-joining live canonical tweets for normal tabs and anti-joining for `Unavailable`. Serve only eligible IDs to the internal ranker. Never give a browser database credentials or raw ingestion rows. |

### Trace a row from each source

For tweet `502`, the [sample file](examples/saved-collections.json) contains
these values. The first two rows come from the worker. The other two show
the proposed private state and the existing card response shape.

| Source | Selected values | What they establish |
| --- | --- | --- |
| `account_likes` | `account_id=111`, `liked_tweet_id=502`, `archive_upload_id=9`, `is_tombstone=0`, `event_id=archive:9:like:502` | Owner 111 liked tweet 502. A second live upload also contains this relationship. |
| `liked_tweet_versions` | `tweet_id=502`, `full_text=''`, `author_account_id=null`, `is_tombstone=1` | There is no usable archive copy of the text. |
| Proposed `private.saved_items` | `owner_id=111`, `tweet_id=502`, `kind=bookmark`, `state=present`, `saved_at=null`, `source_position=18` | The owner also bookmarked it. Observing it at position 18 does not establish its save date. |
| `tweet-cards` | `tweetId=502`, `accountId=900`, `fullText="Which trees provide shade?"`, `quoteTweetId=600` | The card has a known author and quote. Keyword search can find the tweet even with blank archive text. |

The result is a single card with both indicators. If the card disappears,
drop it from search and never fall back to a copy of its text. If the private
projection is unavailable, report a sync error instead of guessing that the
bookmark is absent.

### Verify the actual archive rows

The following read-only query adapts the existing graph verifier for one
authorized account. Use it with the operator's configured database and
bound UInt64 parameter. It is a reconciliation query, not a recommended
per-request query. The production database and private DDL were **not**
directly inspected. The keyed v1 response cannot prove the internal schema.

```sql
SELECT
    toString(liked_tweet_id) AS tweet_id,
    groupUniqArray(toString(archive_upload_id)) AS live_upload_ids
FROM account_likes FINAL
WHERE account_id = {account_id:UInt64} AND is_tombstone = 0
GROUP BY liked_tweet_id
ORDER BY liked_tweet_id DESC
LIMIT 100
```

Expect one row per target as long as at least one contributing upload is live.
For the fixture, `502` has uploads `9` and `10` in either order. For subsequent
pages bind a numeric upper bound on `liked_tweet_id`. Do not sort decimal
strings lexicographically. Use the v1 cursor separately for public API checks.

Before implementing the production adapter, have the control-panel operator
verify the graph delivery flag, schema, version ordering, deletion semantics
and read role. Compare this query's distinct IDs with v1 for the same owner
and snapshot. Record only schema, counts, watermarks and mismatch categories.
Confirm card omissions against the internal gateway separately. A 404,
permission failure or disabled graph is not evidence of an empty collection.

### Define the proposed private gateway response

For synthetic owner `111`, both sources are at generation `1`, write revision
`2`, and removal revision `1` (for likes) / `0` (for bookmarks). The following
proposed first page has a limit of two, scope All and newest tweet order. The
service derives the owner from verified context. The private projection must
have applied each source's current `generation` and `removalRevision` before
returning a page; additive `writeRevision` lag may serve up to
`appliedRevision` with `syncPending: true` so active backfills do not lock
members out of their feed.

```json
{
  "revision": {
    "archive": "example-snapshot",
    "like": {
      "generation": 1,
      "writeRevision": 2,
      "removalRevision": 1,
      "appliedRevision": 2
    },
    "bookmark": {
      "generation": 1,
      "writeRevision": 2,
      "removalRevision": 0,
      "appliedRevision": 2
    }
  },
  "syncPending": false,
  "counts": { "likes": 4, "bookmarks": 2, "both": 1, "distinct": 5 },
  "coverage": { "cards": 4, "indexed": null, "unavailable": 1 },
  "items": [
    {
      "tweetId": "508",
      "liked": true,
      "bookmarked": false,
      "likedAt": "2026-12-16T12:00:00.000Z",
      "bookmarkedAt": null
    },
    {
      "tweetId": "506",
      "liked": false,
      "bookmarked": true,
      "likedAt": null,
      "bookmarkedAt": "2026-12-17T12:00:00.000Z"
    }
  ],
  "nextCursor": "example-opaque-cursor"
}
```

The second page contains `502` and `501`. The gateway browse query inner-joins
live canonical tweets (`is_tombstone = 0`) for `all`, `likes`, `bookmarks`,
and `both`, so unavailable item `504` is excluded before pagination rather
than producing short pages; the separate `Unavailable` view queries the
anti-join explicitly. Both flags on `502` are true even though both dates are
null. ClickHouse does not store LanceDB vector membership, so `coverage.indexed`
stays `null` on browse unless an indexed-ID projection or watermark is synced
to ClickHouse; report vector coverage separately from the embeddings service
or lazily in Meaning mode instead of sending up to 600k IDs to LanceDB per
browse page. Keep scope counts separate from filtered hit counts. The archive
snapshot token must change on graph updates and purges. Confirm how the gateway
will produce it before enabling pagination.

Fetch the page's cards from the existing gateway. The fixture's
`gatewayCards.data.tweets` contains both pages together. Map `tweetId` to
`PortalTweet.id`, `fullText` to `text` and `favoriteCount` to the tweet's
public `likes` count. Keep the viewer's `liked` flag separate. Card `506`
has author `900`, viewer `111`, three public likes, and only a private
bookmark for this viewer. [TweetCard](../src/components/portal/TweetRow.tsx)
never reads [PortalTweet.observedAt](../src/lib/portal/types.ts) (only
[usePortalStream](../src/components/portal/usePortalStream.ts) does), and
existing card adapters such as
[timelinePortalTweet](../src/lib/metaTwitter/profileTimeline.ts) already reuse
`createdAt`. Make `observedAt` optional on `PortalTweet` instead of changing
the `tweet-cards` gateway contract; never substitute the save time. Note that
`PortalTweet` and `TweetRow.tsx` do not currently expand `urls` or display
`replyToUsername` headers (unlike
[TweetComponent](../src/components/TweetComponent.tsx)), and `TweetRow.tsx`
unconditionally renders
[TweetLinkPreviews](../src/components/TweetLinkPreviews.tsx) per card—plan
explicit adapter/renderer support for URL expansion, reply context, and
disabling or batching link previews on Saved.

## Member experience

1. Open **Saved** from the account menu or your own profile. Start on **All**,
   switch to **Likes** or **Bookmarks**, or filter to **Both**. Show one card
   per tweet in All, with independent, text-labeled indicators. Removing a like
   leaves the bookmark intact.
2. See existing archive likes immediately when available. Offer separate,
   initially off **Sync my likes** and **Sync my bookmarks** controls. Allow a
   signed-in member with a verified X identity to use bookmarks without having
   contributed an archive. Explain what is already public before connecting.
3. Open the relevant X timeline with Stream installed. Show progress, distinct
   items observed, last successful upload, and whether earlier items may be
   missing. Acknowledge that imported likes and bookmarks may have different
   start dates. Support resuming an interrupted import.
4. Browse or search by **Keyword** or **Meaning**. Keep scope, author, tweet
   date range, media and reply filters when changing mode. Restore scroll
   position when returning from a thread. Use keyboard-accessible controls,
   mobile layouts, clear focus and screen-reader status announcements.
5. Distinguish saved items, available full cards, and items searchable by
   meaning. Explain delayed indexing. Offer a separate **Unavailable** view
   for permitted ID-only records. Never infer whether an item was deleted,
   protected, opted out or simply absent. Never reconstruct a suppressed card.
6. Allow pause, disconnect, remove synced data for one collection, and delete
   all private data. Describe what each action removes. A CA control does
   not change the member's X account. Leave the existing CA heart independent.

Use **Newest tweets** for mixed historical data. Offer **Recently saved** for
known interaction times, with unknown dates grouped separately. Keep source
order where reliable. An old tweet bookmarked today belongs at the top of
recent saves. Never use tweet creation, upload time or a backfill observation
as the original save time. Show a saved-date filter only for dated records.

## Current inputs

| Input | Verified behavior and consequence |
| --- | --- |
| [Website and archive worker](https://github.com/TheExGenesis/community-archive) at `ef5aa755some` | The [ZIP reader](../src/lib/upload-archive/handleFileUpload.ts) handles optional `like.js` and split files. [Upload options](../src/lib/upload-archive/applyOptionsToArchive.ts) can remove likes. There is no bookmark importer here. Inspect a consenting member's file inventory locally before assuming X supplies bookmark files. |
| [Worker input](../services/process_archive/archive_stream_input.ts) and [ClickHouse writer](../services/process_archive/archive_clickhouse.ts) | The worker retains the liked tweet ID, emits `account_likes` when graph delivery is enabled and writes content-free tombstones to `liked_tweet_versions`. Keep this protection. Verify the live gateway's deduplication, archive replacement, tombstones and purge rules before writing SQL. |
| [Data policy](../src/app/data-policy/page.tsx) and [CA API v1](https://analytics.community-archive.org/v1/openapi.json) | Uploaded archive likes can be public. The keyed API exposes them by account. There is no CA v1 bookmark route. Private sync must never publish a new relationship through this API. [CA-native likes](../src/lib/tweetLikes/server.ts) are separate public reactions. |
| [Control panel](https://github.com/TheExGenesis/community-archive-control-panel) | Owns gateway contracts, ClickHouse DDL, operational checks and deployment. Start with `ops/clickhouse-query-gateway` and `ops/clickhouse-likes-follows`. Access to this repository was unavailable during planning. Confirm actual table names, grants and query plans there. |
| [Community Archive Stream](https://github.com/MaskyS/community-archive-stream) at `799ec682` | The [active classifier](https://github.com/MaskyS/community-archive-stream/blob/799ec682c955197d52704e9db5ba6b8d9cf9c3e0/InterceptorModules/graphqlPayloadAdapter.ts) recognizes Likes. The older [bookmark interceptor](https://github.com/MaskyS/community-archive-stream/blob/799ec682c955197d52704e9db5ba6b8d9cf9c3e0/InterceptorModules/Bookmarks.ts) and [favorite handler](https://github.com/MaskyS/community-archive-stream/blob/799ec682c955197d52704e9db5ba6b8d9cf9c3e0/InterceptorModules/favoriteTweet.ts) are references. The active pipeline needs bookmark reads and confirmed add/remove operations for both kinds. |
| [Embeddings service](https://github.com/TheExGenesis/CA_embeddings_infra) at `e1a4091f` | [LanceDB search](https://github.com/TheExGenesis/CA_embeddings_infra/blob/e1a4091f6e5f664fc31853b9c83f24148f27adc9/src/stores/lancedb-vector-store.ts) already restricts candidates by author. Reuse the ID restriction and [canonical tweet hydration](https://github.com/TheExGenesis/CA_embeddings_infra/blob/e1a4091f6e5f664fc31853b9c83f24148f27adc9/src/stores/tweet-clickhouse-store.ts). Confirm the deployed backend and vector coverage. |
| Local development | OrbStack's `ca-clickhouse` and the gateway under `~/ca-local` use the November 22 export. The December 17 files in `~/ca-anthology/data_in/export/` are newer. Both manifests list tweets and profiles. `num_likes` and `favorite_count` cannot recover who liked which tweet. The September 2024 `source-data/likes.csv` is a historical sample only. |

### Establish production parity before building the UI

Use a server-side `CA_API_KEY` for explicit, read-only development checks. Keep
it out of client code, commits, fixtures and logs. The website itself must use
the internal gateway. A personal API key does not authenticate the website
viewer or authorize access to bookmarks.

1. Read the [live OpenAPI contract](https://analytics.community-archive.org/v1/openapi.json).
   Verify a key with `GET /v1/me`. Resolve an account via `GET /v1/accounts/{account}`.
   Keep IDs as decimal strings throughout JavaScript and JSON. Preserve nullable
   fields. The following example has invented identifiers.
2. Request `GET /v1/accounts/{account}/likes?limit=500`. Follow the opaque
   `next_cursor` unchanged until null, including after short or empty pages.
   Detect repeated cursors, duplicates, out-of-order IDs and changes in total.
   Restart a changing snapshot before claiming completeness. Respect quota,
   timeouts and retry hints.
3. Resolve batches of up to 100 IDs with `GET /v1/tweets?ids=…`. Missing
   IDs are omitted. Rejoin by ID, retain source order, and separately count
   matches, text without a match, missing text with a match, and IDs alone.
   A quote ID requires additional hydration. Keep canonical text authoritative
   for serving. The like row alone cannot populate a full card.

```json
{
  "data": [
    {
      "liked_tweet_id": "1234567890123456789",
      "full_text": null,
      "author_account_id": null
    }
  ],
  "total": 1,
  "next_cursor": null,
  "request_id": "example"
}
```

The local, untracked helper `scripts/check-v1-likes.mjs` checks two 50-row pages,
the live schema, ordering and a single tweet batch. Keep this optional check
outside default CI. It does not exhaust a large account. Add a bounded full
comparison mode with a request estimate, pause/resume and aggregate output.
Use the same input IDs for the production and local comparisons.

Keep account names, personal lists, raw responses and private bookmark data
out of source control. Compare with the [observed coverage](#observed-coverage-on-19-december-2026).

### Prepare repeatable local inputs

- Keep the existing local corpus intact. Use an isolated development database
  or temporary tables keyed to a recorded export ID. Load a small synthetic
  set shaped like the v1 response and attach the owner from the request.
  Include populated and null fields. Test both the newest and oldest pages.
- Extend the synthetic database fixture with raw Stream parser cases for both kinds.
  Include overlapping items, an unknown date, missing tweets, quote, media,
  protected content, re-save, stale replay, folder membership and two owners.
  Validate sanitized payload shapes against an opted-in staging capture before
  freezing the parser. Never create a fake public bookmarks API.
- Extend the local gateway stand-in to serve the proposed private contracts.
  Run identical response and pagination tests against the stand-in and staging.
  Keep separate test cases for the v1 wire format and the internal card format.
  Use real owner data only in a controlled local comparison, with no copied
  text or committed identifiers. Remove temporary rows after the comparison.

## Data ownership and storage

PostgreSQL owns identity, consent, connection state, private changes, deletion
and replay protection. Reuse existing archive ingestion for public likes.
ClickHouse holds a rebuildable projection for browsing and filtering. LanceDB
keeps the existing shared tweet vectors. No bookmark payload or private
interaction enters the shared tweet corpus, public graph or embedding metadata.

### Separate the sources

| Source | Initial contents | Lifecycle |
| --- | --- | --- |
| Archive likes | Current eligible archive edges via the proposed private gateway read | Preserve upload choices and the existing archive deletion and purge behavior. Never copy all public likes into a second permanent private table. |
| Private Stream likes | Explicit additions, positive timeline observations and removals | Overlay the archive baseline for this owner. Removing a private like can hide an older archive like in Saved. It does not redact an existing public upload. |
| Private Stream bookmarks | Positive bookmark observations and removals | Visible only to the owner. Independent consent, deletion and sync status. |
| Optional on-device data | Locally supplied, permitted records | Device-scoped, independently erasable, never used for server indexing. |

### Define the private schema

Place the proposed tables in the `private` schema. Because
[supabase/config.toml](../supabase/config.toml) does not expose `private` to
PostgREST, follow the existing
[public API keys](../src/lib/publicApiKeys.ts) pattern: expose narrow
`public.*` RPCs (`REVOKE ALL FROM PUBLIC, anon, authenticated; GRANT EXECUTE
TO service_role;`) that access `private.*`, and call them from Next.js routes
via `createServerServiceRoleClient({ noStore: true, readSource: 'app' })`.
Passing `readSource: 'app'` is mandatory so staging (`DATA_READ_SOURCE=production`
in [supabaseReadRouting.ts](../src/utils/supabaseReadRouting.ts)) never routes
private Saved reads through the production read bridge. Do not grant direct
table access to the browser, public gateway role or generic export jobs.

| Record | Key and fields | Purpose |
| --- | --- | --- |
| `saved_sources` | Verified owner, kind, enabled state, `generation`, `write_revision`, `removal_revision`, last successful sync, backfill status | Maintain separate consent, distinguish additive lag from destructive lag, and invalidate stale clients on delete/reset. |
| `saved_devices` | Owner, installation, kind, `generation`, authorization status (`active` \| `revoked`), installation credential/binding hash, `last_accepted_sequence` | Bind sync authority to website-approved installations, revoke installations individually on disconnect/delete (even if a Supabase JWT has not expired), resume ordered batches, and reject replay across accounts or generations. |
| `saved_items` | Owner, kind, tweet ID, `state` (`present` \| `removed`), provenance, nullable `saved_at`, `observed_at`, nullable `removed_at`, `source_position`, item `revision` | Store current private state. The unique key includes kind so both actions can coexist; item `revision` and `removed_at` drive multi-device conflict checks and reconciliation. |
| `saved_outbox` | Owner, `generation`, `revision`, `has_removal`, bounded change batch, delivery state | Commit changes and projection work in the same transaction. Drained in batches by a dedicated projection worker (assigned in Discovery—e.g. a loop in `services/process_archive/` or a `control-panel` worker writing to `community_archive_private`, not per-event inserts from Vercel serverless functions). |

Use distinct source state for any future independent connector. Store folder
membership separately as owner, folder and tweet references if folder import
ships. Keep folder names private. Avoid duplicating records for each folder.

### Resolve state consistently

1. Verify the signed-in owner, active installation authorization, connection
   generation, selected kind, expected sequence and consent before writing.
   Validate canonical UInt64 `tweetId`s and reject unknown fields or client-supplied
   text/author metadata. Because PostgreSQL no longer holds the tweet corpus
   ([archive_clickhouse.ts](../services/process_archive/archive_clickhouse.ts)),
   sync ingestion cannot resolve target authors in PostgreSQL alone; canonical
   ClickHouse joins enforce deletion and opt-out suppression on served cards.
   Confirm during discovery whether bare numeric IDs of known opted-out authors
   must also be scrubbed from the owner-only `Unavailable` view (via ClickHouse
   author lookup) and whether an owner's public `explicit_optout` in `/api/opt-in`
   leaves private Saved collections independent or triggers a private purge.
2. Allocate a monotonically increasing `write_revision` (and advance
   `removal_revision` whenever a batch contains a removal or revocation) in
   the same transaction as the change. Acknowledge identical retries without
   repeating the action. Reject sequence gaps with the expected checkpoint.
   Compare each event's `baseRevision` against **`saved_items.revision` for
   that `(owner, kind, tweet_id)`**—not the source's global revision—so
   concurrent updates on two devices for different tweets do not conflict.
   Return per-event outcomes (`applied` | `stale_ignored` | `rejected`) so one
   stale event does not abort an otherwise valid batch. Device clocks alone
   are unreliable.
3. Treat timeline imports as positive observations. Import missing entries,
   preserve known dates and ignore duplicate observations. Give a confirmed
   removal precedence over a stale page or older re-upload, and require a
   newer confirmed save—or an explicit reconciliation escape hatch—to restore
   the item so mobile re-likes are not permanently trapped behind an old
   `removed` tombstone (for example, allow a newer archive upload created
   after `removed_at` or an explicit user-triggered "Reconcile from X" pass
   to promote observed entries back to `present`). A partial timeline, omitted
   archive file or failed import never implies removal.
4. For likes, combine current archive IDs with active private additions and
   subtract current private removals. For bookmarks, use active private rows.
   Group by tweet ID for All and require both flags for Both. Use this same
   membership calculation for browsing, counts, keyword and semantic search.
5. Deliver committed outbox batches to private ClickHouse tables (e.g., in
   `community_archive_private`) ordered for `(owner_id, generation, kind, tweet_id)`
   lookups, and always filter reads by the current `generation` so deletion
   and reset take effect immediately without blocking on synchronous
   `ALTER TABLE DELETE`. Query the latest state per key before filtering
   removals. Track contiguous `applied_generation` and `applied_revision`.
   Fail closed whenever `applied_generation < current_generation` or
   `applied_revision < removal_revision` so a revoked or removed item is never
   served from a stale snapshot. When only additive `add`/`observe` events are
   still in flight (`applied_revision < write_revision` while
   `applied_revision >= removal_revision`), serve up to `applied_revision` and
   surface a non-blocking `syncPending` progress state instead of locking the
   member out of `/me/saved` during an active backfill.
6. Rebuild the projection from current authoritative state, verify counts and
   sampled identities against the source, then switch readers. Exercise
   recovery with duplicate, reordered and interrupted deliveries.

## Website and service contracts

Keep the versioned, browser-safe request types, validators and examples together
in a proposed `src/lib/saved/contract.ts`. Publish the same fixtures to Stream
and check compatibility in both repositories. Follow the [companion API
pattern](companion-api.md) for verified bearer tokens. The existing
[boolean sign-in helper](../src/lib/companion/server.ts) needs an owner-resolving
equivalent for these private operations.

| Proposed surface | Auth and request | Result |
| --- | --- | --- |
| `/me/saved` | Website session cookie + verified numeric X identity (never `getIsMember()` / `dev_as_member`) | Private page with tabs, search, connection settings and progress. |
| `GET /api/me/saved/v1/status` | Website session cookie **or** extension bearer + registered installation | Consent, per-kind progress, last sync, projection readiness and available counts. Only returns current `generation` and checkpoints to website sessions or `active` installations; revoked installations receive `{ authorized: false }` and never learn a newer `generation`. |
| `POST /api/me/saved/v1/query` | Website session cookie + exact `Origin === request.nextUrl.origin` (reject bearer tokens); scope, mode, filters, sort, optional text, cursor and limit | Ordered cards, independent flags, allowed dates, availability, coverage state, `syncPending` flag and next cursor. |
| `POST /api/me/saved/v1/connections` | Website session cookie + exact `Origin === request.nextUrl.origin` (reject bearer tokens); kind, action (`connect` \| `pause` \| `disconnect`), optional installation handshake | Updated consent, installation authorization/revocation and generation status. Disconnecting revokes existing installations so a fresh website-mediated authorization is required to reconnect. |
| `POST /api/me/saved/v1/sync` | Extension bearer + active installation binding **only** (ignore cookies so `chrome-extension://` requests avoid CSRF); generation, installation, kind and ordered operations | Durable acknowledgement, next sequence, revisions and per-event status (`applied` \| `stale_ignored` \| `rejected`). Identical retries return the same checkpoint. |
| `DELETE /api/me/saved/v1/data` | Website session cookie + exact `Origin === request.nextUrl.origin` (reject bearer tokens); selecting one kind or all private data | Immediate `generation` bump, installation revocation and tracked purge status. Public archive removal remains a separate operation. |

Keep page composition in `src/app/me/saved/`, controls in
`src/components/saved/`, authorization and adapters in `src/lib/saved/`,
and route handlers in `src/app/api/me/saved/v1/` with
`export const preferredRegion = 'arn1'` (matching
[tweet-search](../src/app/api/tweet-search/route.ts) to avoid transatlantic
round trips to Helsinki ClickHouse and London Supabase). Update
[middleware](../src/middleware.ts) carefully:
- Profiles live at `/user/[account_id]`, so `/me` does not collide with
  profile paths.
- Keep `/api/me/saved/v1/status` and `/api/me/saved/v1/sync` **out of**
  `requiresLogin()` (which checks only Supabase cookies and would `401`
  bearer-authenticated extension calls before they reach the route handler);
  authenticate them inside the handlers as `/api/companion/v1/*` does.
- Add `/me/saved` and `/api/me/saved/` to Stage 6 strict privacy headers
  (`Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`,
  `X-Robots-Tag: noindex, nofollow`, matching `/birdseye`), and disallow
  `/me/` in [robots.ts](../src/app/robots.ts).
- Do not let `/api/me/saved/v1/sync` or Saved page interactions fight
  middleware Stage 3b's default `20 req/min` (`5 req/min` in `SG`) shared
  `api` IP bucket: a 7,767-like backfill at 100 events/batch needs 78 calls
  (1,000–6,000 at 100k–600k scale), and per-card link previews would exhaust
  the same bucket on a single page. Per `AGENTS.md`, do not add new per-IP
  in-memory middleware rate limits; instead, enforce per-owner/installation
  throttling server-side, size backfill batches appropriately (e.g., up to
  500 events/batch after measuring payload and DB cost), and disable or batch
  per-card link previews on `/me/saved`.

A proposed query for media in either collection would use this body.

```json
{
  "scope": "all",
  "mode": "semantic",
  "query": "how cities adapt to heat",
  "filters": { "hasMedia": true },
  "sort": "relevance",
  "cursor": null,
  "limit": 30
}
```

Use `all | likes | bookmarks | both` and `browse | keyword | semantic`.
Return one item per ID with `liked`, `bookmarked`, separate nullable
`likedAt` and `bookmarkedAt`, and a complete `PortalTweet` for available
cards. Keep `nextCursor`, `revision` and scope-level coverage outside
the item list. Report unavailable counts separately from empty search results.

A proposed sync request for an observed bookmark would use this body.

```json
{
  "generation": 3,
  "installation": "example-installation",
  "kind": "bookmark",
  "events": [
    {
      "sequence": 42,
      "baseRevision": 27,
      "operation": "observe",
      "tweetId": "1234567890123456789",
      "observedAt": "2026-12-19T10:00:00Z",
      "savedAt": null,
      "position": 18
    }
  ]
}
```

Use `add`, `remove` and `observe` with `kind` equal to `like` or `bookmark`.
Validate decimal IDs, timestamp bounds, enum values, batch size and body size.
Reject unknown fields including client-supplied owners, raw payloads and tokens.
Start with 100–500 events per sync batch (sized against middleware/throughput
budgets and payload limits) and 30 cards per page, capped at 100. Adjust
after measuring latency and memory. Keep user text in request bodies and out
of URLs, error traces, SQL logs and session replay.

### Enforce the private boundary

- Derive the numeric X account (`UInt64`, `/^\d{1,20}$/`) from a verified
  Supabase session and trusted provider identity (`identities` /
  `app_metadata.provider_id`). Reject anonymous sessions, missing or
  non-numeric identities (note that [staging.md](staging.md) defaults
  `STAGING_DEV_LOGIN_PROVIDER_ID=mock_alice`, so staging Saved testing needs
  a numeric mock ID), and invalid bearer tokens even when cookies exist.
  Enforce strict `Origin === request.nextUrl.origin` on cookie-authenticated
  routes and reject cookies on bearer-only extension sync. Bind each extension
  installation to an explicit website-approved record and revoke it on
  disconnect/delete. Check active X account consistency on device and pause
  on mismatch or uncertainty.
- Route signed-out page visits to the existing cached sign-in experience.
  Reject unauthenticated API requests before corpus reads. Use
  `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, and
  vary on authorization and cookies. Clear in-memory results on logout or
  account change—including shared module-level caches touched by `TweetCard`
  ([viewerAccountIdPromise](../src/components/portal/AddToProfileButton.tsx)
  and the [tweet-likes client store](../src/lib/tweetLikes/client.ts)).
  Exclude private pages from indexing, static generation, prefetch caches,
  public share links, and PostHog session replay (wrap `/me/saved` in
  `.ph-no-capture` matching
  [BirdseyeView](../src/components/birdseye/BirdseyeView.tsx), or stop session
  recording on the route, because [posthog.ts](../src/lib/posthog.ts) runs
  with `autocapture: true` and `disable_session_recording: false`).
- Send only server-derived owner context over authenticated internal routes.
  Separate private gateway credentials and grants from public v1. Scope
  cursors to the owner, collection, filters, sort, generation and revision.
  Reject an expired or mismatched cursor and restart on a changed snapshot.
- Return explicit failures for invalid input, expired authentication, consent
  denial, stale sync state and upstream outages. A timeout or unavailable
  gateway returns a non-cacheable error, never a successful empty feed.
- Check consent at ingestion, handle changes through removal and tombstones,
  and keep served projections policy-safe. Wire owner deletion, archive purge,
  target deletion and author opt-out into their respective cleanup paths.
  Avoid per-result Supabase consent lookups. Keep service-role access inside
  narrowly authorized server operations.

## Stream import and ongoing sync

Implement a dedicated private path before the existing public relay in
[Intercept.ts](https://github.com/MaskyS/community-archive-stream/blob/799ec682c955197d52704e9db5ba6b8d9cf9c3e0/contents/Intercept.ts).
Audit [extensionIntercept.ts](https://github.com/MaskyS/community-archive-stream/blob/799ec682c955197d52704e9db5ba6b8d9cf9c3e0/contents/extensionIntercept.ts)
and its background handler. The existing generic path forwards intercepted
payloads. Never send bookmark timelines, private like lists or viewer-specific
flags through that path. Strip viewer state from normal timeline payloads
before forwarding anything to the public collector. Test this with sync both
enabled and disabled.

1. **Verify actual operations.** Inspect sanitized, opted-in examples from the
   target extension build for Likes, Bookmarks, favorite, unfavorite, bookmark
   creation and deletion. Check Relay, fetch and XHR. Verify request variables,
   signed-in viewer, returned item IDs, pagination and application-level
   success. Do not assume historical operation names or an HTTP 200 establish
   success. Skip promoted, suggested, nested quote and unrelated timeline items.
2. **Import both histories.** Use the existing archive graph for contributed
   likes. Offer separate guided visits to X Likes and Bookmarks. Read pages
   the member loads, preserve order, deduplicate overlapping pages and show
   partial progress. Resume by revisiting the timeline and merging repeated
   pages. Keep the original archive upload choice independent of private sync.
3. **Capture live changes.** Correlate a successful mutation with its target
   ID and active account. Queue only the allowlisted event. Ignore canceled,
   failed and optimistic UI changes. Treat page messages as untrusted. Keep
   credentials and the authenticated network call in the extension background.
   Never forward X credentials, cookies, full responses or text to CA.
4. **Deliver safely.** Persist a bounded, per-owner queue in extension storage.
   Retry transient failures with backoff, respect server retry hints, stop
   on revocation and surface persistent errors. On restart, resume after the
   acknowledged sequence. Quarantine account switches. Clear the relevant
   queue and local index when deleting a connection's data.
5. **Reconcile other devices.** Refresh positive observations when the user
   revisits X. A phone-only removal can remain unknown. Show last observation
   separately from last delivery. Only infer removals from a source proven
   complete at a newer revision. Offer manual reconciliation when completeness
   cannot be established. Do not promise background coverage while X is closed.

If members need unattended historical or mobile reconciliation, evaluate
the official X [bookmarks](https://docs.x.com/x-api/users/get-bookmarks)
and [liked posts](https://docs.x.com/x-api/users/get-liked-posts) endpoints
separately. Verify current pagination limits and completeness with an
authorized test account. Request only the required read scopes for the enabled
kind. Confirm [costs](https://docs.x.com/x-api/getting-started/pricing) and
obtain approval before paid use. No X write scopes are needed.

## Browse and search

### Share one candidate set

Add narrow private gateway operations for membership, counts, browse and
keyword lookup. Keep the private projection isolated from public gateway
queries, exports and research tools. Resolve the owner's set once per request
with the chosen scope and common filters. Use the same set for semantic
ranking. Carry a revision and reject stale results before returning them.

Use a stable cursor over the chosen sort key and numeric tweet ID. For mixed
dates, include the known-date group in the key. For normal tabs (`all`,
`likes`, `bookmarks`, `both`), inner-join live canonical tweets in the gateway
query before applying filters and limits so unavailable targets never cause
short pages or wasted hydration loops; serve `Unavailable` via the explicit
anti-join. Keep bounded refill fallback only if a race drops a card between
membership selection and `tweet-cards` hydration. Compute scope counts
separately from rendering, return `coverage.indexed: null` on browse unless
an indexed-ID projection exists, and label unknown counts as pending.

### Render full cards

Hydrate only the selected IDs with [fetchTweetCards](../src/lib/clickhouseCorpusReads.ts)
in batches of at most 100. Restore input order from the returned map. Map to
`PortalTweet` using the [website adapters](website-architecture.md) and
[tweet text helpers](../src/lib/tweetText.ts), making `PortalTweet.observedAt`
optional so `tweet-cards` needs no contract change. Preserve complete text,
authors, media type and dimensions, retweet attribution and nested quoted
tweet payloads, and add explicit opt-in support for expanded `urls` and
`replyToUsername` context (neither is rendered by
[TweetRow.tsx](../src/components/portal/TweetRow.tsx) today). Render
[TweetCard](../src/components/TweetCard.tsx) with a prop to suppress (or
batch) per-card [TweetLinkPreviews](../src/components/TweetLinkPreviews.tsx)
fetches so rendering 30 cards never fires 30 `/api/tweets/[id]/link-previews`
requests. Keep Saved indicators and actions outside the renderer. Add
`'saved'` to `TweetOrigin` / `TWEET_ORIGINS` in
[navigation.ts](../src/lib/navigation.ts) for thread back-links, and restore
scroll/filter/query state from `sessionStorage` rather than encoding private
query terms into `/me/saved?q=...` `returnTo` URLs. Reuse existing
unavailable-quote handling. Do not trigger one external lookup per card.

### Search by keyword

Reuse [existing search semantics](../src/lib/clickhouseSearch.ts) for phrases
and matching all words. Apply author, media, reply, tweet-date and known
saved-date filters to the selected collection. Compare the ClickHouse query
plans for restricting by owner first and filtering text first. Record rows and
bytes read for rare and common terms. Keep text in the canonical projection.
Avoid copying full text per member or searching the entire archive in the client.

### Search by meaning

1. Add an authenticated internal operation to the embeddings service. The
   gateway resolves the authorized candidate IDs. Transfer them over a private,
   bounded channel or issue a short-lived, single-owner reference for the
   service to redeem. Never expose a public `liked_by` or `bookmarked_by`
   filter. Do not send membership or tweet IDs to the query embedding provider.
   Disclose query processing and disable query logging across services.
2. Generalize the [author search strategy](https://github.com/TheExGenesis/CA_embeddings_infra/blob/e1a4091f6e5f664fc31853b9c83f24148f27adc9/ops/lancedb-vector/README.md)
   accounting for the deployed LanceDB layout documented in
   [lancedb.md](research/embedding-providers/lancedb.md) (`id UInt64` and
   `Float16[1024]`, 1-bit `IVF_RQ` with 4,096 partitions and `nprobes(64)`).
   Embed the query once and restrict vector search before ranking. Reuse
   existing tweet vectors. Start by testing exact search (`bypassVectorIndex()`)
   through 20,000 IDs and prefiltered approximate search above that. Do not
   pass 100k–600k IDs as a giant JSON array or SQL `IN (...)` predicate if
   parsing or memory spikes: benchmark binary/Arrow ID transfer, server-side
   short-lived allowlist references, or chunked top-k merging, and sweep
   `minimumNprobes`/`maximumNprobes` above 20,000 IDs so probing 1.56% of
   partitions does not collapse recall or underfill results. Tune a
   Saved-specific similarity threshold below the global `0.65` default
   ([semantic.ts](../src/lib/agentSearch/semantic.ts)) so small personal
   collections return their closest matches rather than empty sets.
3. Apply the existing canonical hydration and policy boundary, verify returned
   IDs against the selected collection and restore similarity order. Break ties
   by ID. Keep a bounded ranked result window with a private, expiring cursor.
   Do not silently fall back to a global search or to a different mode.
4. Test recall against exact results at multiple collection sizes. Compare
   sparse and dense scopes, including terms with no global top-k overlap.
   Report vector coverage separately from card coverage. Keep browse and
   keyword search available when semantic indexing is delayed or offline.

### Handle missing tweets

For the first release, allow only eligible canonical cards and permitted
unavailable references. Never use legacy CSV text, anonymous archive copies,
or private Stream payloads to bypass deletion or consent rules.

As a separate follow-up, evaluate explicit local ZIP import for otherwise
unavailable text. Process only supported files on device, isolate the index by
account, provide removal and test zero network disclosure. Resolve treatment
of protected, withdrawn and unattributed records before enabling previews.
If local semantic indexing is feasible, keep its vectors and model isolated
and label device-only results. Defer X folder import, CA-native bookmarks and
any changes to X itself until the core feature is proven.

## Delivery sequence

Build each slice for **both** collections. Keep writes, projection reads, the
Saved page and semantic search independently switchable. Treat the following
rows as proposed review units. Work on fixtures, UI and parsers can overlap
once the contracts agree.

| Order | Repository and change | Evidence required before advancing |
| --- | --- | --- |
| 1 | Website, local gateway and control panel — pin v1 and private fixtures, confirm live graph semantics and measure identical ID samples | A repeatable coverage report separates archive edges, full cards, indexed tweets and unavailable items. Sanitized Stream fixtures cover both kinds. |
| 2 | Website and Supabase — add `private.*` schema, `service_role`-only `public.*` RPCs (`readSource: 'app'`), per-installation authorization, device sequence, purge handling, split-auth endpoints (`preferredRegion = 'arn1'`) and outbox | Two-owner isolation, replay, per-installation revocation, cross-origin rejection and reset tests pass locally and on approved staging (with a numeric mock `provider_id`). Record the migration requirement and regenerated `src/database-types.ts`. |
| 3 | Control panel and projection worker — provision private grants (e.g. in `community_archive_private`), batched outbox delivery, generation-scoped reads, rebuild, removal, counts, browse (inner-join live / anti-join unavailable) and keyword routes | Compare source and projection after replays, additive lag, removal lag and deletion. Verify the gateway contract on staging and release it before dependent clients. |
| 4 | Embeddings infrastructure — implement restricted candidate search, large-allowlist transport, probe/threshold tuning and operational limits | Compare exact and approximate results across >20k prefilters, measure cost and verify no out-of-scope results. Confirm how `coverage.indexed` is surfaced. Release the internal endpoint before enabling Meaning. |
| 5 | Website — add Saved navigation, `TweetOrigin: 'saved'`, controls, adapted `TweetCard` (URL expansion, reply context, suppressed/batched link previews), filters, empty states, `.ph-no-capture` replay block, analytics and data policy copy | Both collections work on synthetic accounts and real authorized staging data. Verify desktop, mobile, signed-out, logout cache reset and zero per-card link-preview fan-out. Deploy the sync API before distributing Stream. |
| 6 | Stream — ship independent opt-ins, private timeline import, mutation capture, bounded delivery and account switching | A staging browser test imports, adds, removes, retries, switches account and disconnects for each kind. Public collector receives no private events. |
| 7 | All repositories — run an opt-in pilot, then expand access | Check coverage, latency, projection lag, error rates, deletion evidence and member feedback. Document partial sync and outstanding coverage limitations before wider release. |

### Repository requirements

- Follow [declarative schemas](supabase-declarative-schemas.md) and
  [staging](staging.md). Align `supabase/schemas/` and migrations, review
  grants and RLS (`REVOKE ALL` on `public.*` RPCs from `PUBLIC, anon,
  authenticated`, `GRANT EXECUTE` to `service_role`), and regenerate
  [client types](../src/database-types.ts) for the new RPC contracts. Pass
  `{ readSource: 'app', noStore: true }` on every Saved Supabase client call.
  Same-repository Supabase PRs can synchronize shared staging. Plan that
  change before opening the PR. Run `pnpm migrations:check` before merging a
  migration. Mark production migration required, obtain explicit approval for
  application and verify the ledger again afterward.
- Follow the [archive worker runbook](../services/process_archive/README_DOCKER.md)
  for any changes to archive ordering or graph delivery. Make ordinal capture
  optional for older archives. Do not rewrite historical uploads to invent dates.
- Register the page in [analytics routes](../src/lib/analyticsRoutes.ts).
  Define the Saved feature and interaction names in the [product action
  schema](../src/lib/productActionSchema.ts). Call `captureProductAction` for
  tab change, search submission, filter change, open result, connect, pause,
  retry and delete. Only signed-in events, with no IDs, query terms, content,
  labels, folder names or result URLs. Check automatic capture and replay too.
- Update [data-policy/page.tsx](../src/app/data-policy/page.tsx) (including
  reconciling its existing PostHog session-replay text with
  [posthog.ts](../src/lib/posthog.ts) and `.ph-no-capture` on Saved), uploader
  and extension copy to distinguish public archive contributions from private
  sync. Review `public/llms.txt`, `src/app/robots.ts` (disallow `/me/`),
  `/docs` and the gateway OpenAPI document together. Keep public archive likes
  discoverable via keyed v1. Keep Saved and bookmarks out of public APIs,
  exports and crawlers. Document any public contract change in all affected
  surfaces in the same release.
- Use focused checks from [Contributing](../CONTRIBUTING.md) for each changed
  path. Run the corresponding unit, database policy, service and browser
  tests. Obtain approval before broad suites, live writes, production
  migrations or deployments. This plan authorizes none of those operations.

## Acceptance tests

| Area | Required result |
| --- | --- |
| Parity | Validate the published v1 shape, nullable fields, string IDs above JavaScript's safe integer range, pagination through empty pages, and omitted tweet lookups. A missing upstream response is an explicit error. |
| Membership | With A liked, B bookmarked and C both, All returns three, Likes two, Bookmarks two and Both one. Unlike C and verify C stays bookmarked. Re-like C and replay an old remove; verify the new like survives. Unlike C on desktop, re-like C on mobile, then run reconciliation (or upload a newer archive); verify C is not permanently trapped. |
| Ordering | Bookmark an old tweet today, import unknown timestamps, page across ties and change scope mid-request. Verify `Newest tweets` (`508, 506, 502, 501`) and `Recently saved` (`506, 508` then undated `502, 501`) diverge cleanly without mislabeling dates, leaking old scopes or repeating rows. |
| Rendering | Verify long text, expanded links, multiple media, videos, quotes, replies, deleted quotes, missing targets, thread back-navigation (restoring scroll/filters without queries in URLs), zero per-card link-preview request storms, and desktop/mobile parity against ordinary cards. |
| Sync | Exercise an offline restart, duplicate tabs, concurrent two-device edits on different tweets (`baseRevision` per item), partial-batch stale events, out-of-order delivery, additive backfill lag (`syncPending` without read lockout), removal lag (fail closed), partial import, account switching, an X application error inside HTTP 200, a mobile-only change and a stale/revoked installation reconnecting after disconnect or deletion. |
| Authorization | Test two owners, forged body fields, invalid bearer with valid cookies, bearer token sent to cookie-only routes (`query`/`connections`/`DELETE data`), cross-origin cookie writes, revoked installation calling `GET /status` after reconnect, expired grants, cursor reuse, stale `removalRevision`/`generation`, non-numeric mock IDs and signed-out visits. Verify zero cross-owner results and no public bookmark routes. |
| Privacy and deletion | Trace an opt-out, archive removal, individual removal, disconnect and full deletion through PostgreSQL, queues, ClickHouse, search results, browser storage, module-level `TweetCard` caches on logout, PostHog `.ph-no-capture` replay blocking and logs. Verify shared canonical data survives private deletion unless independently withdrawn. |
| Search | Compare keyword and semantic filters against the same membership set. Check missing vectors, stale candidates, zero matches, partial hydration, provider timeout, and a semantic result missing from the global shortlist. |
| Load | Benchmark 100, 10k, 20k, 20,001, 100k and 600k IDs. Record cold and warm p50/p95, peak memory, bytes read, candidate transfer, recall at 20, projection lag and purge time. Compare to existing signed-in search on the same machines. |

Set pilot performance budgets from measured baselines before rollout. Treat
any unauthorized result, replay after purge, protected content capture or
private event in a public sink as a release blocker. A successful request
with no matching items must be distinguishable from an outage.

## Operate and roll back

Track aggregate counts of accepted and rejected batches, queue age, revision
gaps, hydration misses, indexing coverage, endpoint latency and failures.
Keep personal diagnostics owner-visible only. Alert on stuck purges and
delivery gaps. Avoid owner IDs, tweet IDs, raw requests and cursors in metrics.

1. For semantic regressions, disable Meaning independently. For incorrect
   membership or suspected disclosure, block affected private reads and new
   writes at the server first. An installed extension may lag a rollback.
2. Preserve committed removal records and keep revocation and purge workers
   running. Disconnect stops new collection. Deleting private data also
   advances the generation and invalidates pending batches, cursors, local
   queues and caches. Notify offline devices to clear data on reconnection.
   Explain that clearing private overrides can reveal existing public archive
   likes again. Offer the separate archive-removal flow.
3. Roll clients back to the last compatible version. Keep additive schema
   changes in place. Rebuild only the private projection from authoritative
   sources and verify isolation, version parity and deletion checks before
   restoring reads. Never repopulate private bookmarks from unrelated logs.
4. Record the failure, affected scopes and verification results. Re-enable
   the smallest affected capability for the pilot first.

## Decisions to close during discovery

- **Coverage & indexed counts.** How many IDs resolve in the same production
  sample, local snapshot and embedding index? Decide how `coverage.indexed`
  is surfaced (ClickHouse-synced indexed marker vs. lazy Meaning-mode lookup)
  without passing 600k IDs to LanceDB on browse. Use these results to
  prioritize device-only search and decide how prominently to show unavailable
  items.
- **Projection worker runtime & ClickHouse DB.** Assign where the
  `saved_outbox` worker runs (`services/process_archive/` vs. a dedicated
  `control-panel` service), its ClickHouse batching interval, and whether
  private Saved tables live in the existing `community_archive_private`
  database.
- **Opt-out & `Unavailable` policy.** Decide whether bare numeric IDs of
  known opted-out authors may remain in the owner-only `Unavailable` view or
  must be filtered via ClickHouse author lookup, and whether an owner's public
  `explicit_optout` in `/api/opt-in` leaves private Saved collections
  independent or triggers a private purge.
- **Historical completeness & reconciliation.** Which timeline formats, folder
  views and mutation acknowledgements can the current X client expose
  reliably? Agree on the exact reconciliation escape hatch for mobile re-saves
  over prior `removed` rows. Ship honest partial-import status unless
  completeness can be demonstrated.
- **Gateway & LanceDB limits.** Which live graph views, sync batch sizes
  (within middleware/server throttling), snapshot boundaries, >20k candidate
  transfer / `minimumNprobes` settings and Saved similarity threshold pass the
  large-collection tests? Document the chosen limits in the control-panel
  contract.
- **Retention.** Agree on removal retention, offline retry expiry, backup
  expiration and a measurable purge deadline before enabling private writes.
  Reject expired or revoked installations until they complete a fresh website
  authorization against the current generation.
