# Ask the archive (agentic search)

`/search/ask` lets a Community Archive member (opted in or with an uploaded
archive) ask a question about members' tweets. An agent searches the archive
through the ClickHouse
gateway, follows threads and quote posts, scores candidates, and streams an
answer whose claims cite tweets inline. The page renders the cited tweets with
`TweetCard`, the other posts the search found, and a coverage note.

## Who is asking

The workflow's first step looks up the asker's archive profile (handle,
display name, bio) through the gateway by account id (`asker.ts`), alongside
the conversation's earlier turns, and appends it to the system prompt
(`askerInstructions` in `agent.ts`). The model then reads "my tweets" as
`--from @handle` and can pitch an answer to the asker. The bio is quoted as
data, clipped to 300 characters, and never stored with the run. The lookup
has a two-second budget; on a miss or failure, or for the development
preview's `dev` account, the question runs without it.

## How a question runs

1. `POST /api/agent-search` checks the viewer (`src/lib/agentSearch/eligibility.ts`),
   then admits the question (`budget.ts`, `runStore.ts`): one database call
   (`agent_search_admit`) checks that nobody else owns the conversation, the
   member's daily and monthly counts and running run, and the global daily
   spend, and
   stores the run as `running` under a search run id (`asr_…`) the server
   picked. Two requests can never both take the last slot, and a store error
   refuses the question. Only then does the route start the
   `agentSearchWorkflow` (`src/workflows/agentSearch.ts`), record its workflow
   run id on the row, and stream it back with the search run id in the
   `x-workflow-run-id` header. Before admission it closes the member's runs
   whose workflow already ended without recording a result (`runs.ts`).
   `GET /api/agent-search/{runId}/stream` lets a refreshed page reconnect, and
   `POST /api/agent-search/{runId}/cancel` (the page's Stop button) cancels the
   workflow and closes the run record; only the asker can read or stop a run.
   A Stop pressed before the page has the run id is held until the id
   arrives, and a run closed while it was starting is stopped by the start
   route or by the workflow's first step. Both stream responses always end
   with a `finish` chunk (`stream.ts`), because the page's transport keeps
   reconnecting until it sees one: a cancelled run's stream is never closed
   (seen locally: the start route's stream stayed open until its 300 s limit
   after a Stop), so while a read waits the route checks the workflow's
   status every 5 s and finishes once the run is over; a cancelled or expired
   run (`RunExpiredError`) answers a reconnect with a finish alone. `vercel.json` sets `supportsCancellation` on the reconnect
   route so a closed tab ends its function; the start route is left without
   it, since it must finish recording the workflow run once admitted.
2. The workflow runs AI SDK 7's `WorkflowAgent` with one tool, `bash`
   (`src/lib/agentSearch/agent.ts`): the model writes command lines and the
   archive's results come back as files in a shell workspace (see
   [The workspace](#the-workspace)). Each command is a durable step. Every
   archive read goes through the gateway (`gateway.ts`), which applies
   opt-outs. The page receives the command's summary, the tweet files it
   wrote and the tweets it touched; the model receives only stdout and
   stderr, capped at about 10,000 characters (with a note of how many lines
   were left out), and the exit code. `AGENT_SEARCH_TOOLS=typed`
   switches back to the earlier typed tools (`find_people`, `search_tweets`,
   `semantic_search`, `collect_and_score`, `score_tweets`, `get_thread`,
   `get_quote_posts`, `get_tweets`, implemented in `toolImpl.ts`), which pass
   compact tweets to the model.
3. The agent starts with keyword searches, adding semantic search for ideas
   phrased many ways. When a question's answer is a set of posts and the
   searches are too many and too noisy to read, it collects a file of
   candidates (up to 1,000) and scores each one against a yes/no question
   (`classifier.ts`), optionally with what counts as yes and as no
   (`score ... --yes-if "..." --no-if "..."`). The scorer sees one tweet's
   text, its parent's text for a reply, and those words, nothing else, and
   reads them literally; the prompt tells the agent to ask one plain
   condition and to keep authors, dates and counts in `jq`. The default
   scorer is OpenAI's Decisions API (one `predicate` question per post, 100
   requests at a time; definitions are appended to the question); Jev 1.14
   through OpenRouter (definitions go in its `criteria` field) and an LLM
   with structured output are alternatives. Jev takes up to 50 posts a
   request (kept under about 30 KB, where OpenRouter would switch it to a
   slower long-context mode), 8 requests at a time. Both make up to three
   attempts on rate limits, server errors and dropped connections. They wait
   as long as `Retry-After` asks, never past the run's deadline; a wait over
   10 seconds ends the retries, and one request told to wait holds the
   others back. A rejected key, spent credits or a spend limit stop the
   scorer at once, as does a missing endpoint for Jev. A refused answer is a
   lost post, and a score that loses fewer than a tenth of its posts returns
   the rest. When Decisions or Jev fails and the other's key is set, the
   other scores every post instead. Replies are scored with their parent's
   text, taken from the tweets being scored or the run's fetched tweets
   before the gateway is asked.
4. The answer cites single tweets as `[[t:<id>]]` (alone on a line, the tweet
   shows whole), quotes them as `[[q:<id> | exact words]]` (checked word for
   word), and shows sets of tweets as lists,
   `[[posts: <label> | lists/<name>.jsonl | <view>]]` (a workspace file) or
   `[[posts: <label> | <id>, <id>]]`. The label may be empty (a short list
   inside the prose, no heading). The view (`listView.ts`) is the agent's
   default: tweets, `by author`, `people`, or `people, <n> each`; readers can
   switch between tweets and people. A citation or listed tweet counts only
   if its id came back from a tool in the same conversation, in this run or an
   earlier turn (`citations.ts`); a list's file resolves to the ids the
   command that wrote it reported. The page marks other ids as unverified and
   the run record lists them. The page and the stored run apply the same rule.
5. The last step stores the run (`runStore.ts`): question, answer, cited and
   invalid ids, and tool calls. The answer is the last model step's text. A
   run of up to 20 model steps may not call tools on its last step, so it
   always ends with an answer. A model error, or a finish other than `stop`
   (cut off at the token limit, content filter), marks the run `failed` with
   the reason in `error`; any partial answer is kept and shown as unfinished.
   Two steps in a row in which every tool call failed (the archive is down)
   end the run with that error.

### Fast and deep

A question is searched at one of two depths (`depth.ts`), chosen with the
Fast / Deep toggle in the composer and sent as `depth` in the request body:

| Depth  | Reasoning effort                       | Steps | Semantic searches | Prompt                                     |
| ------ | -------------------------------------- | ----- | ----------------- | ------------------------------------------ |
| `fast` | `low`                                  | 8     | 2                 | One round of gathering, then the answer    |
| `deep` | the model's (`MODEL_REASONING_EFFORT`) | 20    | 6                 | Several rounds, `expand`, as before depths |

Fast is the default: a request with no `depth` runs fast, and any other
value is refused with 400. There is one workflow, one `bash` tool and one
prompt base; the fast prompt is the v2 prompt with its working text and
survey example cut to a single round and its own counts (`agent.ts`), and
the deep prompt is unchanged. The `v1` prompt and the typed tools take only
the counts. A workflow run whose input carries no depth started before
depths existed; it replays as deep, so it keeps its 20 steps and its effort.

The page remembers the toggle in the browser (`localStorage`). An answer
searched fast in this visit offers "Search deeper", which asks
`Search deeper: <the question>` as a deep follow-up in the same
conversation, so it starts from the files the fast run left in `/work`. It
counts as a question like any other and does not move the toggle. The depth
of a stored answer is not recorded, so a reopened conversation offers none.
Both controls send a product event (`depth_changed`, `searched_deeper`
under `ask_archive`) with no content.

## The workspace

The shell is [just-bash](https://www.npmjs.com/package/just-bash), a bash
interpreter in TypeScript with an in-memory file system: no network, no
processes, no python or node, and the `hardened` execution limits (90 s per
command, bounded by the run's deadline; 8 MB of output; 64 MB of files). Its
usual tools (`jq`, `grep`, `sort`, `uniq`, `wc`, `head`, `cut`, `awk`, `sed`)
work on files under `/work`, and archive commands are added
(`src/lib/agentSearch/workspace/commands.ts`):

| Command                                                                                                                            | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search <words> [--or w1,w2] [--with w1,w2] [--phrase] [--from @h] [--reply-to @h] [--since D] [--until D] [--sort …] [--limit N]` | Keyword search; several words match every word in any order unless `--phrase` asks for the exact phrase (`--all`, the old opt-in, is still accepted); `--or` adds alternatives (the words or any of these) and `--with` narrows (the words and at least one of these, one every-word search per pair; at most 9 searches together), each with the same filters and sort; `--any`, which read as the second but meant the first, now fails with a message naming both; JSONL tweets to stdout (50 by default, up to 1,000) |
| `semantic "<idea>" [--from @h] [--k N] [--threshold 0-1]`                                                                          | Meaning search (below), 100 results by default; rows carry `distance`                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `people <name or handle>`                                                                                                          | Members and accounts matching a name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `timeline @handle [--since D] [--until D] [--oldest] [--no-replies] [--retweets] [--limit N]`                                      | That person's own tweets by date, newest first (200 by default, up to 3,000; no retweets unless asked), from API v1                                                                                                                                                                                                                                                                                                                                                                                                       |
| `score <file> "<yes/no question>" [--yes-if "..."] [--no-if "..."] [--no-parent]`                                                  | Scores every tweet in a file; rows gain `p`, best first. `--yes-if` and `--no-if` say what counts as yes and as no                                                                                                                                                                                                                                                                                                                                                                                                        |
| `expand <file> [--min-p P] [--seeds N] [--limit N]`                                                                                | The threads and quote posts around a scored file's best tweets (`p` ≥ 0.7, 15 by default, up to 40, four at a time); prints the tweets not already in the file (300 by default, up to 1,000), to score next                                                                                                                                                                                                                                                                                                               |
| `thread <id>`, `quotes <id>`, `tweets <id…>`, `show <id>`                                                                          | A thread, quote posts, tweets by id (also from stdin), one tweet in full with its quoted tweet (`show` prints text, not rows; both tweets can be cited)                                                                                                                                                                                                                                                                                                                                                                   |
| `par '<command with {}>' word…` or `par '<command>' '<command>'…`                                                                  | Runs up to 30 command lines, 6 at a time, output in the order given (a `for` loop runs them one after another). Their searches share one command's three search slots, and each line runs with `pipefail`                                                                                                                                                                                                                                                                                                                 |

A tweet file is JSONL, one tweet per line: `id`, `author`, `date`, `likes`,
`reposts`, `replyTo`, `quotes`, `media`, `p` when scored, and `text`. Each
command writes a one-line summary to stderr (`search “x”: 120 tweets · 85
authors · 2023-01 to 2025-06 · more exist`), which the model sees, and a
shorter one for the page (`Searched “x” · 120 tweets`).

`search` with `--or` or `--with` (and `collect_and_score`) runs one gateway
search per term, three terms at a time (`SEARCH_CONCURRENCY` in
`toolImpl.ts`), each reading its pages one at a time, and returns once every
term is done, so the agent sees one combined result. One shell command
line never has more than those three searches in flight, whatever it runs:
its searches share three slots (`slots.ts`, carried on the run's limits
into `searchTweets`), so `par` over several searches queues them instead of
stacking up to 18 on the gateway. The gateway
shares two running and four queued searches across the whole site and
answers `503 Search is busy` past that; a search retries a busy answer twice
(after 0.5 s and 1.5 s) while the run has time left. Gateway-side queueing
for bursts is
[control-panel#309](https://github.com/TheExGenesis/community-archive-control-panel/issues/309).

Each command runs in a fresh shell, because a workflow step may run in
another process. Between commands, and between turns of a conversation, the
workspace is carried as a manifest (`workspace/manifest.ts`): for each tweet
file, its ids in order with `p` and up to 8 short fields the agent added (a
group label, say), never tweet text. A file is rebuilt only when a command
reads it, by fetching its ids through the gateway again, so a tweet whose
author has opted out since drops out. Other files (counts, notes) are carried
as text for the rest of the run (up to 20,000 characters) but are never
stored with the answer, since they may hold tweet text. A tweet file written
as one JSON array or as multi-line objects (jq without `-c`, or without
`[]` after `-s`) is kept and rebuilt as JSON Lines; a file that is neither
tweets nor short text is not kept. Either way the command's stderr says so,
first, so the agent does not later find the file changed or gone.

The agent's tool calls of one turn are started together, so shell commands
run one at a time in call order (`createSlots(1)` in the workflow and in the
eval's in-process shell): two at once would both start from the same files
and the same count of semantic searches, and each would get its own search
slots. The prompt tells the agent to use `par` inside one call instead. A
search waiting for a slot gives up as soon as the run's deadline passes or
the run is stopped, and so does the wait before a busy-gateway retry.

A command that makes several archive calls keeps what answered when some
fail, so the agent does not pay for the same calls twice. A search term that
fails, or a page after a search's first, a `timeline` page after the first, a
lookup batch in `tweets` or `semantic`, and a batch of accounts in `ties`
each lose only their own part. The command prints the rows it has, exits 0,
and says on stderr what failed and what to run again (the failed search
terms by name, the accounts `ties` could not check), and its summary on the
page ends ", partial". A reply whose parent could not be fetched is scored
on its own words, and `score` says how many were. Three things still fail
outright: a command in which no call answered (so the shell command reads as
the archive being down), Stop, and rebuilding a workspace file, which must
not take a failed lookup for deleted tweets. The typed tools report
`failedTerms` the same way.

Each command's output reports the changes it made (`workspace`) and the ids in
each tweet file it wrote (`files`). The stored run keeps the summary, exit
code, `files`, tweet-file changes and tweet ids (`history.ts`), never stdout,
stderr or notes. A follow-up rebuilds the workspace by replaying the earlier
turns' changes in order, and its question lists those files.

## Semantic search

`semantic` (and the typed `semantic_search`) calls the Tweetstack embeddings
API (`POST https://embed.tweetstack.app/embeddings/search`, Qwen3-Embedding-4B
over the archive; `semantic.ts`). It takes about 1 s, or 2–9 s with a
username filter on a prolific member (measured 2026-10-15), and a run gets 6
calls; the seventh returns an error telling the agent to use keyword search.
Its timeout (20 s) is bounded by the run's deadline. Ask sends
`with_payload: false`, so the API returns only tweet ids with a distance. The
API drops opted-out members' and deleted tweets when it reads results, but
their vectors stay in its index; the ids are fetched again through the
gateway anyway, keeping the API's order and distance. A username filter
searches all of that member's tweets, but the API compares the handle
case-sensitively, so `semantic.ts` sends the member directory's spelling. A
failed semantic call does not count as the archive being down.

Inside a command, archive calls run in turn unless they are independent:
`search` asks for its first page alone and the rest three at a time, `--or`
and `--with` search three terms at a time (so one command keeps at most three
searches in flight), id lookups go 100 ids per call with four calls in
flight, and `par` runs six command lines together, all of them sharing the
command's three search slots. just-bash itself runs
`&`, `;` and loops one command after another. Deleted tweets are left out of
a page, so a short or empty page does not end a search; a null `nextOffset`
does, and no page past offset 5,000 is asked for.

`timeline` reads `GET /v1/accounts/{account}/tweets` on the gateway host
(200 per page, keyset cursor). Production `/v1` accepts only personal `cak_`
keys, so it sends `COMMUNITY_ARCHIVE_API_KEY` first when that is set and moves
to `CLICKHOUSE_ANALYTICS_API_TOKEN` once on a `401` or `403`; the local
stand-in takes the gateway token. It follows `next_cursor` through short and empty
pages until the cursor is null or it has `--limit` tweets, and stops early,
saying so, on a cursor it already followed or after `ceil(limit / 200) + 10`
pages. A `429` or `503` is retried after `Retry-After` (at most 10 s, 1 s when
absent), up to three attempts, never past the run's deadline or after Stop. A
`422` (too broad for the API's query budget) prints the tweets already read,
marked partial, and tells the agent to narrow with `--since`/`--until`; it
exits 1, because the agent has to change the command. Any other failure after
the first page (a timeout, the API busy past its retries, the run's deadline)
also keeps the tweets read, but exits 0.
When `COMMUNITY_ARCHIVE_API_V1_URL` names another host, that host gets one key
(the public key, else the gateway token) and no fallback. The keyed API allows
60 requests a minute and two in flight per account, so a `par` of several
timelines leans on the `429` retry; a budget of Ask's own on `/v1` is a gateway
change (control-panel).

The prompt steers semantic search to paraphrased ideas, surveys and
investigative questions, and keyword search to names, handles, exact phrases
and dates; the two are combined by merging files and scoring.

Before release, the maintainer of the API should confirm how it handles
opt-outs (the re-fetch drops opted-out tweets from results, but the index may
still match them) and how fresh its index is.

## Cost

Spend is recorded as it happens, so the global daily cap counts runs still in
progress and a stopped or failed run keeps what it spent (`usage.ts`):

- Each planner call adds its tokens and cost to the run inside the model step,
  as soon as the provider reports usage (`EnvLanguageModel` with a run id). A
  failed write fails the call. The cost is what OpenRouter charged when the
  streamed call reports it (`usage.cost`), else the price-table estimate. For
  DeepSeek V4.1 Flash the table holds the dearest endpoints' price, so an
  estimate can be several times the real charge.
- The shell's `score` (and the typed `collect_and_score` and `score_tweets`)
  add their scorer cost before they return or throw. A scorer that fails
  part-way throws a `ScoringError` carrying the cost of the calls that
  succeeded; when the other scorer takes over, that cost is added to its own.
  Shell commands and these two tools are never retried, since a retry pays
  for all the scoring again; gateway-only tools retry once. Semantic search
  has no charge.
- Writes are increments (`agent_search_add_usage`), so concurrent steps of one
  run never overwrite each other, and status updates never touch spend.
- A run does not start when the planner, or the `llm` scorer, has no price or
  a malformed price override; the route answers 503.

Prices are standard-tier, short-context list prices; long-context surcharges
are not modelled.

The admin dashboard (`/admin`, "Ask the archive usage";
`src/app/admin/askUsageData.ts`) shows questions, askers, failures, own-key
questions, tokens and house spend by UTC day for the last 14 days, today's
spend against the global cap, and the month so far. It reads the run records'
counters only, never questions or answers.

## History

A question and its follow-ups form a conversation, keyed by the page's chat id
(`?c=<id>` in the URL). Each run stores its `conversation_id` and the answer as
UI message parts (`parts`), built in `history.ts` with every tweet reduced to
its id. Workflow keeps a run's own data only 7 days after it ends on Vercel Pro
(1 day on Hobby), so history never replays the event log.

- `GET /api/agent-search/conversations` lists the viewer's recent conversations.
- `GET /api/agent-search/conversations/{id}` rebuilds one. It answers at once
  with the messages, their tweets still as references, and `pendingTweetIds`
  in the order the page wants them: cited in the prose (chips and quotes),
  then shown in the answers' lists, then the rest the searches returned
  (`historyTweets.ts`). It spends up to 1.5 s fetching the prose-cited ones
  first (`tweets`), so a quick gateway fills the chips before the first
  paint; cited ids the gateway had nothing for are `unavailableTweetIds`.
  People lookups keep only handles, not bios. A run still answering is
  reconnected through its stream.
- `POST /api/agent-search/conversations/{id}/tweets` `{ ids }` (up to 100)
  fetches those tweets through the gateway, so a post whose author opted out
  since drops out of old answers. Every id reads the same tweet-cards route,
  100 a call, prose-cited ids first. Only the asker may call it, and only with ids the
  conversation's stored runs hold; a deleted conversation has none. It
  answers `{ tweets, failed }`: an id in neither is gone (deleted, or opted
  out).
- The page (`AgentSearch.tsx`, `tweetLoader.ts`) renders the conversation as
  soon as the messages arrive, with every cited and listed tweet's place
  held, and fetches the pending ids in batches, cited first, three requests
  at a time. Each batch rebuilds the answers' views from the tweets in hand
  (`messageView.ts`), so numbering, lists, scores, people grouping and the
  sources fill in without moving. A batch that fails is tried three times
  with backoff; after that its tweets read "Couldn't load this tweet ·
  Retry". That is distinct from "unverified" (a citation the searches never
  returned) and from "no longer available" (the gateway returned nothing:
  deleted, or the author opted out), which the view lists in
  `answer.unavailable` so a later change can replace the prose that still
  names those authors.
- The start route refuses a conversation id that belongs to someone else.

### Sharing

A member may share a conversation from its header (Share). A row in
`agent_search_shared_conversations` (conversation id, account id, when) makes
the same link (`/search/ask?c=<id>`) readable by anyone, signed in or not;
Stop sharing removes the row, and deleting the conversation or all history
removes it too. Sharing is by conversation, so follow-ups asked later are
shared as well. The link shows the questions and answers with the tweets they
cite, never who asked; a run still answering is left out.

- `POST` / `DELETE /api/agent-search/conversations/{id}/share` share and stop
  sharing. The asker only; `409 no_answer_yet` until an answer is stored.
- `GET /api/agent-search/conversations/{id}` and its `tweets` route answer a
  shared conversation to anyone (`conversationAccess.ts`): the asker gets it
  whole with `shared`, anyone else gets `readOnly: true`. Every run under the
  id must belong to the member who shared it, or nothing is shown
  (`sharedConversation.ts`). An unshared conversation is refused as before.
- The page renders a shared conversation to a visitor who cannot ask (signed
  out, or not a member) in guest mode: no history, no composer, a note with a
  sign-in link, and the first question as the link preview's title. A member
  reading another member's conversation sees it read-only with the way to a
  question of their own.

### Follow-up questions

The page sends only `{ id, question, depth }`. The server never takes earlier turns
from the browser: the workflow's first step (`context.ts`) rebuilds them from
the asker's stored runs of that conversation. The typed tools' tweets are
fetched again through the gateway; a shell command's are not, since a stored
command reaches the model as its summary and file names only (fetching the
hundreds or thousands of tweets it touched was 15 to 35 gateway calls per
follow-up, all discarded). Tool outputs are converted with the tool definitions, so
each one is compacted by its `toModelOutput` as when the model first saw it,
and a tool call left without a result by a Stop is ignored. The model sees the
last 3 earlier turns (`MAX_CONTEXT_TURNS`); the page shows the whole
conversation. Citations may use tweets from any earlier turn. Stored shell
commands come back as their summary and the files they wrote, and the
workspace is rebuilt from every earlier turn's tweet files, so a follow-up
can work on `lists/` from the last answer.

Models cross Workflow step boundaries as `EnvLanguageModel`, which serializes
only its `provider:model` spec (and a fast run's reasoning effort). Provider models would otherwise serialize their
resolved headers, including the API key, into the event log.

## Configuration

| Variable                                                                                                        | Default                                          | Purpose                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AGENT_SEARCH_MODEL`                                                                                            | `openrouter:deepseek/deepseek-v4.1-flash`        | Planner (`openai:` or `openrouter:` spec); `openai:gpt-6.1-sol` is the alternative                                                                                                               |
| `AGENT_SEARCH_REASONING_EFFORT`                                                                                 | per model (`MODEL_REASONING_EFFORT`)             | Planner effort for every run, over the depth's and the model's: `none`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max`; `default` sends none. Unlisted models get their provider's default |
| `AGENT_SEARCH_PROVIDER_MAX_LATENCY_P90`                                                                         | `2`                                              | Planner's OpenRouter `preferred_max_latency` in seconds at p90; slower providers move down the list but are never blocked. `off` sends none                                                      |
| `AGENT_SEARCH_PROVIDER_ONLY`                                                                                    |                                                  | Comma-separated OpenRouter provider slugs the planner may use (`together`, `baseten/fast`), for pinned pilots. A pinned host must still be ZDR, or the call fails                                |
| `AGENT_SEARCH_PROVIDER_IGNORE`                                                                                  |                                                  | Comma-separated OpenRouter provider slugs the planner skips                                                                                                                                      |
| `AGENT_SEARCH_TOOLS`                                                                                            | `bash`                                           | `typed` gives the agent the earlier typed tools instead of the shell. A run keeps the mode it started with                                                                                       |
| `AGENT_SEARCH_PROMPT`                                                                                           | `v2-examples`                                    | `v1` (numbered procedure) or `v2` (goal and definition of done, no examples) instead of the default. The route passes it to the run, which keeps it                                              |
| `AGENT_SEARCH_KEEP_REASONING`                                                                                   | on                                               | `off` stops putting each step's reasoning back on its tool call (the workflow agent drops it between steps; DeepSeek expects it back)                                                            |
| `AGENT_SEARCH_STALL_REMINDER`                                                                                   | on                                               | `off` stops the reminder to take stock after a repeated command or three commands in a row that found nothing new                                                                                |
| `COMMUNITY_ARCHIVE_API_V1_URL`, `COMMUNITY_ARCHIVE_API_KEY`                                                     | `/v1` on the gateway host; the gateway token     | Where `timeline` reads API v1, and with which key                                                                                                                                                |
| `SEMANTIC_SEARCH_URL`                                                                                           | `https://embed.tweetstack.app/embeddings/search` | Semantic search endpoint                                                                                                                                                                         |
| `OPENROUTER_API_BASE_URL`                                                                                       | `https://openrouter.ai/api/v1`                   | OpenRouter base URL (the Daily Digest's name); falls back to `OPENROUTER_BASE_URL`, then the default                                                                                             |
| `AGENT_SEARCH_SCORER`                                                                                           | unset                                            | `decisions`, `jev` or `llm`. Unset: Decisions with an OpenAI key, else Jev with an OpenRouter key, else the LLM. Decisions and Jev fall back to each other when both keys are set                |
| `AGENT_SEARCH_SCORER_MODEL`                                                                                     | `openai:gpt-6-luna`                              | Model for the `llm` scorer                                                                                                                                                                       |
| `AGENT_SEARCH_SCORER_REASONING`                                                                                 | `low`                                            | `llm` scorer reasoning effort (`none`, `low`, `medium`, `high`)                                                                                                                                  |
| `OPENAI_API_KEY` / `OPENROUTER_API_KEY`                                                                         |                                                  | Provider keys; OpenRouter calls send `data_collection: deny, zdr: true`                                                                                                                          |
| `AGENT_SEARCH_DAILY_LIMIT`                                                                                      | `10`                                             | Questions per member per UTC day                                                                                                                                                                 |
| `AGENT_SEARCH_MONTHLY_LIMIT`                                                                                    | `30`                                             | Questions per member per UTC month, counted like the daily limit; the page shows whichever runs out first                                                                                        |
| `AGENT_SEARCH_LAUNCHED`                                                                                         | off                                              | Set to `true` to show Ask the archive to members; until then only admins see it (see below)                                                                                                      |
| `AGENT_SEARCH_ENABLED`                                                                                          | on                                               | Set to `false` to pause new questions (history still works); see below                                                                                                                           |
| `AGENT_SEARCH_GLOBAL_DAILY_USD`                                                                                 | `25`                                             | Global daily spend kill switch                                                                                                                                                                   |
| `AGENT_SEARCH_RUN_DEADLINE_MS`                                                                                  | `300000`                                         | A run's time limit: after it no gateway or scorer call starts, each call's timeout is cut to the time left, and the next model step must answer without tools                                    |
| `AGENT_SEARCH_STALE_RUN_MS`                                                                                     | `600000`                                         | When a running run stops blocking a new one; never less than the deadline plus 2 minutes. A run whose workflow has ended stops blocking at once                                                  |
| `AGENT_SEARCH_INPUT_USD_PER_MTOK`, `AGENT_SEARCH_OUTPUT_USD_PER_MTOK`, `AGENT_SEARCH_CACHED_INPUT_USD_PER_MTOK` | price table                                      | Planner prices. Required for any model not in `MODEL_PRICES_USD_PER_MTOK`, including every `openrouter:` model. Cached input defaults to the input override when only that is set                |
| `AGENT_SEARCH_SCORER_INPUT_USD_PER_MTOK`, `..._OUTPUT_...`, `..._CACHED_INPUT_...`                              | price table                                      | Same for the `llm` scorer (Decisions is priced at $0.10 per million input tokens; Jev reports its own cost)                                                                                      |
| `AGENT_SEARCH_RUN_STORE`                                                                                        | file outside production                          | `file` forces the local JSON store                                                                                                                                                               |
| `AGENT_SEARCH_KEY_SECRET`                                                                                       | unset                                            | At least 32 characters. Seals members' own OpenRouter keys (below); unset, own keys are refused                                                                                                  |

The default planner runs on OpenRouter, so `OPENROUTER_API_KEY` must be set in
Production and Preview. It is the same key the Daily Digest uses
(`docs/daily-digest.md`). The default scorer stays on OpenAI Decisions
(`OPENAI_API_KEY`).

### A member's own OpenRouter key

A member may pay for their questions with their own OpenRouter key and ask ten
times the daily and monthly limits (`AGENT_SEARCH_DAILY_LIMIT` x 10 and
`AGENT_SEARCH_MONTHLY_LIMIT` x 10, counting all of that day's or month's
questions; house questions keep their own counts). They add it from the
"N left today" popover or the Ask the archive section in Settings.

- **Where it lives.** In the member's browser (localStorage). The page sends it
  with each question in the `x-openrouter-key` header. The server keeps no copy,
  so there is no key table to leak.
- **Before a run.** The start route checks it with OpenRouter
  (`GET /api/v1/key`) and refuses a key that is invalid, free tier, a management
  key, or out of limit or budget, with a code the page explains
  (`own_key_*`).
- **In the workflow.** Workflow inputs and step arguments are kept in the
  event log, so the route seals the key first: AES-256-GCM under
  `AGENT_SEARCH_KEY_SECRET`, with the run id as authenticated data
  (`ownKey.ts`). Only the sealed text crosses steps; the model step opens it
  just before each call. A refusal by OpenRouter mid-run (401, 402, 403, 429)
  fails the run with a plain message; it never falls back to the house key.
- **Spend.** The run records `key_source = 'own'`. Planner calls on the
  member's key add tokens but no cost, so `cost_usd` and the global daily cap
  count house spend only. The scorer and the semantic search still run on the
  house, so own-key questions still stop when the global cap is reached.

### Launching Ask the archive

`AGENT_SEARCH_LAUNCHED` is the launch flag (`src/lib/agentSearch/enabled.ts`).
Unset means not launched, so the feature can ship to production before members
see it. Until it is set to `true` (or `1`, `on`, `yes`), only admins
(`isAdminUser`) see Ask the archive; for everyone else:

- The "Ask the archive" nav item and the search-box entry points are hidden
  (`/api/auth/navigation` reports `askVisible: false` and `askEnabled: false`).
- `/search/ask` answers 404.
- `POST /api/agent-search` and `POST /api/agent-search/key` answer
  `404 { error: 'not_found' }` before any check, admission or spend.

Local development needs `AGENT_SEARCH_LAUNCHED=true` too, unless you sign in
as an admin.

### Pausing Ask the archive

`AGENT_SEARCH_ENABLED` is the off switch (`src/lib/agentSearch/enabled.ts`).
Unset means on: the feature already needs migrations and keys before it can
run, and a switch that defaulted off would leave a fresh deploy silently dead.
Set it to `false` (or `0`, `off`, `no`) to pause without a deploy:

- `POST /api/agent-search` refuses new questions with `503 { error: 'disabled' }`
  before any check, admission or spend.
- The Ask page replaces its composer with "Ask the archive is paused"; members
  can still open and delete their conversations (the conversation routes are
  unaffected).
- The search-box entry points (Ask AI on `/search`, the ⌘↵ chip in the
  homepage and header boxes) hide; `/api/auth/navigation` reports `askEnabled`.
- The nav item stays and leads to the paused page.

The gateway variables (`CLICKHOUSE_SEARCH_API_URL`, `CLICKHOUSE_ANALYTICS_API_URL`,
`CLICKHOUSE_ANALYTICS_API_TOKEN`) are the site's existing ones. The route sets
`maxDuration = 300`; the repository default is 15 seconds.

## Planner reasoning

The planner's reasoning effort is `AGENT_SEARCH_REASONING_EFFORT` when set,
else the run's own (a fast run asks for `low`), else the model's entry in
`MODEL_REASONING_EFFORT` (`model.ts`). A model with no entry runs
at its provider's default, which can be far from what was meant: on OpenRouter
Gemini 3.5 Flash-Lite defaults to `minimal`.

OpenRouter returns a model's reasoning as `reasoning_details` and expects it
back on the assistant message that made the tool calls. `EnvLanguageModel`
carries each step's details on its first tool call and puts them back on the
message before the next call. Without them, Gemini models lose their thought
signatures between tool calls.

## Planner routing

Planner calls on OpenRouter send the run id as `session_id`, so the run stays on
one provider from its first call and keeps its prompt cache (without it,
OpenRouter pins only after a cache hit). They also send
`preferred_max_latency: { p90: 2 }`, which moves providers slower than 2 s at p90
down the list without replacing OpenRouter's default routing; `order` and `sort`
would replace it. Measured median time to first output per call was 0.7-1.8 s by
host in local runs. `AGENT_SEARCH_PROVIDER_ONLY` pins a pilot to one host (use
`only`, not `order`); `AGENT_SEARCH_PROVIDER_IGNORE` skips hosts. The scorer's
calls carry only the no-retention flags.

## Data handling and retention

What leaves the site for a question, and what deleting reaches. The page's
"How questions are handled" disclosure (`QuestionHandling.tsx`) says the same in
plain words; keep the two in step.

- **The planner model** (OpenRouter by default) receives the question, earlier
  turns as compact context, and the tool outputs, which include tweet text.
  OpenRouter calls carry `zdr: true` and `data_collection: deny`. The run id
  goes out as OpenRouter's `session_id`, which keeps a run on one provider
  (warm prompt cache) and groups its calls in OpenRouter's logs.
- **Semantic search** sends the agent's own search phrase (its wording of the
  idea, not necessarily the question verbatim) to the Community Archive's
  embeddings API.
- **Web search (opt-in)** lets the member toggle **Web search** in the composer
  (`webSearch: true`). When on, planner calls on OpenRouter include OpenRouter's
  `openrouter:web_search` server tool (`engine: 'auto'`, up to 3 searches of 5
  results with `low` context) alongside the archive tools (never on the final
  answer-only step). OpenRouter runs the search server-side (falling back to
  Exa for models without native search, compatible with ZDR) and reports its
  charge in `usage.cost`, which `usage.ts` counts against house spend or the
  member's own OpenRouter key. Search queries the agent writes go to
  OpenRouter's search backend.
- **The relevance check** sends tweet text and the agent's yes-or-no criterion
  to OpenAI's Decisions API (or the configured scorer). When that scorer
  fails and the other's key is set, the same text goes to the other: Jev
  through OpenRouter, with `zdr: true` and `data_collection: deny`, or
  OpenAI's Decisions API.
- **Run records** (`agent_search_runs`) keep the question, the answer as message
  parts with tweets reduced to ids, the workspace manifest (ids and scores),
  tool calls and usage. Deleting a conversation clears the content and sets
  `deleted_at`; started time, status, tokens, cost and key source stay, so the
  daily and monthly limits and the spend cap still count the run.
- **Workflow's run data** (step inputs and outputs, including the question and
  tweet text) is kept by Workflow until its retention ends, about 7 days after
  the run on Vercel Pro. Deleting a conversation does not reach it; the delete
  confirmation says so.
- **A member's own OpenRouter key** stays in their browser and reaches the
  workflow only sealed (see above). Our database never stores it; the sealed
  copy is in Workflow's run data until that retention ends.

## Run storage

Production stores runs in `public.agent_search_runs`
(`supabase/migrations/20261030120000_agent_search_runs.sql`), written with the
service-role client; RLS is on with no user grants. Two functions, also
service role only, do the writes that must be atomic:
`agent_search_add_usage` (`20261030120100_agent_search_usage.sql`) and
`agent_search_admit` (`20261030120200_agent_search_admission.sql`, which also
adds `workflow_run_id`). Outside production the store is JSON files under
`.agent-search-runs/` (git-ignored) with the same rules, so local development
never writes production Supabase. The migrations must be applied to production
by hand before release (see AGENTS.md).

## Local development

Without production gateway credentials, use the local ClickHouse and gateway
stand-in described in `~/ca-local/README.md` (loaded from the public Parquet
export). Then:

    env $(grep -v '^#' ~/ca-local/gateway/site.env | xargs) OPENAI_API_KEY=... pnpm dev

Visit `/search/ask?as=member`: in development the member preview cookie acts as
an eligible viewer with account `dev`. It is ignored outside development.

The local store also keeps two timing logs beside each run:
`<id>.calls.jsonl` (each planner call: host, tokens, total time, time to the
first output and to the first text or tool call) and `<id>.commands.jsonl`
(each shell command: its gateway, semantic and scorer calls with their summed
and in-flight time, and the archive commands they ran under, from
`trace.ts`). `node scripts/agent-search/timing.mjs --latest 1 --steps` turns
them into a time budget for the run.

## Evaluation

`scripts/agent-search/` holds a 30-question set across six kinds of question
(answer keys are tweet ids) and a runner that uses the same agent in-process.
It runs deep unless given `--depth fast`, so results stay comparable with
earlier ones. See `scripts/agent-search/README.md`.
