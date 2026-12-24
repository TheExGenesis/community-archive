# Docs

- [Use cases](./use-cases.md) examples of things to discover or build with the archive.

- [Agent entry point](https://www.community-archive.org/llms.txt) machine-readable index of the docs and API usage.
- [Website docs](https://www.community-archive.org/docs) quickstart for agents, developers, and researchers.
- [API docs](./api-doc.md) download the daily Parquet export, query the public API, search tweets by meaning with the semantic search API, or access your own private raw archive.
- [Declarative schemas](./supabase-declarative-schemas.md) how to evolve the database using ordered schema files and migrations.
- [Daily Digest](./daily-digest.md) explains the editorial lab, reproducible generation runs, publication boundary, and rollout gates.
- [Website architecture](./website-architecture.md) feature ownership, tweet contracts, and client state boundaries.
- [Likes and bookmarks implementation plan](likes-and-bookmarks-implementation-plan.md) proposed private browsing, search, Stream sync, and rollout across repositories.
- [Companion API](./companion-api.md) shared feature services, extension authentication, and versioned client contracts.
- [Website performance](./website-performance.md) loading boundaries, selective prefetch, and measurement semantics.
- [Hyperobservability](./hyperobservability.md) server exception capture, the replayable API error log line, and the `signal` issue inbox that PostHog, Grafana, Vercel and the autorefresh host feed.
- [Archive insertion performance plan](./archive-insertion-performance-plan.md) testable staged/COPY and membership design that preserves the Supabase contract.
- [Quickstart Jupyter notebook](https://colab.research.google.com/drive/109XOgTWj-sajpAYhDCNPfts5zvdkpi_s) that you can run in your browser. Shows how to fetch all tweets for a given user in Python, and do some basic analysis like find the most common used phrases, and plot the amount of likes over time.

## Code examples / demos

- Fetch a tweet by ID & display it
  - https://codepen.io/DefenderOfBasic/pen/OJKGdPx?editors=1010

## Ecosystem

- [Volara](https://volara.xyz/) - "decentralized data marketplace for twitter data". They have tools to scrape your data & distribute it.

Static site generators

- [Tweetback](https://github.com/tweetback/tweetback) given a twitter archive, generates a simple static site you can self host. [Live demo](https://www.zachleat.com/twitter/)
- [helgridly/canonize](https://github.com/helgridly/canonize) generate a static site as a "personal canon"

Misc

- [deepfates's python script](https://gist.github.com/deepfates/78c9515ec2c2f263d6a65a19dd10162d) to preprocess a twitter archive for LLM fine-tuning, or just viewing as markdown/in Obsidian. See [twitter thread on it](https://x.com/deepfates/status/1858234863587049678)
- [DefenderOfBasic/twitter-semantic-search](https://github.com/DefenderOfBasic/twitter-semantic-search) with CloudFlare backend. Given a twitter archive, generate embeddings, insert them into a cloud vector DB, and a simple frontend to search.

[Nitter](https://github.com/zedeus/nitter) is an open source twitter frontend. It doesn't host data but can be used to access twitter without being rate limited (how? because they cache stuff?)
