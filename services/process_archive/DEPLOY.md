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
