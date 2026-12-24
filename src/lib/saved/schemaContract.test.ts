import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SAVED_BACKFILL_STATUSES, SAVED_INSTALLATION_PATTERN } from './contract'

const ROOT = process.cwd()
const read = (relPath: string) => readFileSync(join(ROOT, relPath), 'utf8')

const TABLES_SQL = read('supabase/schemas/020_tables.sql')
const INDEXES_SQL = read('supabase/schemas/030_indexes.sql')
const FUNCTIONS_SQL = read('supabase/schemas/070_functions.sql')
const TRIGGERS_SQL = read('supabase/schemas/080_triggers.sql')
const GRANTS_SQL = read('supabase/schemas/090_policy_grants.sql')
const MIGRATION_SQL = read(
  'supabase/migrations/20261219120000_private_saved_collections.sql',
)
const DB_TYPES_TS = read('src/database-types.ts')

const SAVED_TABLES = [
  'private.saved_sources',
  'private.saved_devices',
  'private.saved_items',
  'private.saved_outbox',
] as const

const SAVED_INDEXES = [
  'saved_sources_owner_user_idx',
  'saved_devices_active_source_idx',
  'saved_items_owner_kind_state_updated_idx',
  'saved_items_owner_kind_revision_idx',
  'saved_outbox_pending_idx',
  'saved_outbox_owner_kind_gen_rev_idx',
] as const

const SAVED_RPCS = [
  {
    name: 'saved_get_status',
    sig: 'public.saved_get_status(text, text, text)',
    args: ['p_owner_account_id', 'p_installation_id', 'p_binding_sha256'],
  },
  {
    name: 'saved_manage_connection',
    sig: 'public.saved_manage_connection(uuid, text, text, text, text, text)',
    args: [
      'p_owner_user_id',
      'p_owner_account_id',
      'p_kind',
      'p_action',
      'p_installation_id',
      'p_binding_sha256',
    ],
  },
  {
    name: 'saved_apply_sync_batch',
    sig: 'public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text)',
    args: [
      'p_owner_account_id',
      'p_kind',
      'p_generation',
      'p_installation_id',
      'p_binding_sha256',
      'p_events',
      'p_backfill_status',
    ],
  },
  {
    name: 'saved_delete_data',
    sig: 'public.saved_delete_data(uuid, text, text)',
    args: ['p_owner_user_id', 'p_owner_account_id', 'p_scope'],
  },
] as const

function extractFunctionBlock(sql: string, name: string, schema = 'public'): string {
  const marker = `CREATE OR REPLACE FUNCTION ${schema}.${name}(`
  const start = sql.indexOf(marker)
  if (start === -1) throw new Error(`Missing function ${schema}.${name}`)
  const end = sql.indexOf('\n$$;', start)
  if (end === -1) throw new Error(`Unterminated function ${schema}.${name}`)
  return sql.slice(start, end + 4)
}

describe('private Saved schema, migration, grants, and RPC contract', () => {
  it('declares all four private.saved_* tables in both declarative schema and migration', () => {
    for (const table of SAVED_TABLES) {
      expect(TABLES_SQL).toContain(`CREATE TABLE ${table} (`)
      expect(MIGRATION_SQL).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`)
      expect(TABLES_SQL).toContain(`ALTER TABLE ${table} OWNER TO postgres;`)
      expect(MIGRATION_SQL).toContain(`ALTER TABLE ${table} OWNER TO postgres;`)
    }
  })

  it('enforces required keys, numeric formats, state checks, and contract alignment', () => {
    for (const sql of [TABLES_SQL, MIGRATION_SQL]) {
      expect(sql).toContain("owner_account_id ~ '^[0-9]{1,20}$'")
      expect(sql).toContain("kind IN ('like', 'bookmark')")
      expect(sql).toContain("tweet_id ~ '^[1-9][0-9]{0,19}$'")
      expect(sql).toContain("status IN ('active', 'revoked')")
      expect(sql).toContain("state IN ('present', 'removed')")
      expect(sql).toContain(
        "delivery_state IN ('pending', 'delivered', 'expired')",
      )
      expect(sql).toContain('generation bigint NOT NULL DEFAULT 1 CHECK (generation >= 1)')
      expect(sql).toContain('write_revision bigint NOT NULL DEFAULT 0 CHECK (write_revision >= 0)')
      expect(sql).toContain('removal_revision bigint NOT NULL DEFAULT 0 CHECK (removal_revision >= 0)')
      expect(sql).toContain('CHECK (removal_revision <= write_revision)')
      expect(sql).toContain("binding_sha256 text NOT NULL CHECK (binding_sha256 ~ '^[0-9a-f]{64}$')")
      expect(sql).toContain('last_accepted_sequence bigint NOT NULL DEFAULT 0 CHECK (last_accepted_sequence >= 0)')
      expect(sql).toContain('sync_window_started_at timestamptz')
      expect(sql).toContain('sync_window_batches integer NOT NULL DEFAULT 0 CHECK (sync_window_batches >= 0)')
      expect(sql).toContain('sync_window_events integer NOT NULL DEFAULT 0 CHECK (sync_window_events >= 0)')
      expect(sql).toContain('CHECK ((status = \'revoked\') = (revoked_at IS NOT NULL))')
      expect(sql).toContain(`installation_id ~ '${SAVED_INSTALLATION_PATTERN.source}'`)
      for (const status of SAVED_BACKFILL_STATUSES) {
        expect(sql).toContain(`'${status}'`)
      }
    }
  })

  it('declares matching secondary indexes in 030_indexes.sql and the migration', () => {
    for (const idx of SAVED_INDEXES) {
      expect(INDEXES_SQL).toContain(`CREATE INDEX IF NOT EXISTS ${idx}`)
      expect(MIGRATION_SQL).toContain(`CREATE INDEX IF NOT EXISTS ${idx}`)
    }
  })

  it('keeps all four public.saved_* function bodies byte-identical between schema and migration', () => {
    for (const rpc of SAVED_RPCS) {
      const schemaBody = extractFunctionBlock(FUNCTIONS_SQL, rpc.name)
      const migrationBody = extractFunctionBlock(MIGRATION_SQL, rpc.name)
      expect(migrationBody).toBe(schemaBody)
      expect(schemaBody).toContain('SECURITY DEFINER')
      expect(schemaBody).toContain("SET search_path = ''")
      expect(FUNCTIONS_SQL).toContain(`ALTER FUNCTION ${rpc.sig} OWNER TO postgres;`)
      expect(MIGRATION_SQL).toContain(`ALTER FUNCTION ${rpc.sig} OWNER TO postgres;`)
    }
  })

  it('enforces RLS and least-privilege grants across schemas and migration', () => {
    for (const table of SAVED_TABLES) {
      expect(GRANTS_SQL).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`)
      expect(MIGRATION_SQL).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`)
      expect(GRANTS_SQL).toContain(table)
      expect(MIGRATION_SQL).toContain(table)
    }
    expect(GRANTS_SQL).toContain(
      'FROM PUBLIC, anon, authenticated, readclient, service_role;',
    )
    expect(GRANTS_SQL).toContain('REVOKE ALL ON SEQUENCE private.saved_outbox_id_seq')
    expect(MIGRATION_SQL).toContain(
      'REVOKE ALL ON SEQUENCE private.saved_outbox_id_seq',
    )

    for (const rpc of SAVED_RPCS) {
      expect(GRANTS_SQL).toContain(
        `REVOKE ALL ON FUNCTION ${rpc.sig}\n  FROM PUBLIC, anon, authenticated, readclient;`,
      )
      expect(GRANTS_SQL).toContain(
        `GRANT EXECUTE ON FUNCTION ${rpc.sig} TO service_role;`,
      )
      expect(FUNCTIONS_SQL).toContain(
        `REVOKE ALL ON FUNCTION ${rpc.sig} FROM PUBLIC, anon, authenticated;`,
      )
      expect(FUNCTIONS_SQL).toContain(
        `GRANT EXECUTE ON FUNCTION ${rpc.sig} TO service_role;`,
      )
      expect(MIGRATION_SQL).toContain(
        `REVOKE ALL ON FUNCTION ${rpc.sig} FROM PUBLIC, anon, authenticated;`,
      )
      expect(MIGRATION_SQL).toContain(
        `GRANT EXECUTE ON FUNCTION ${rpc.sig} TO service_role;`,
      )
      expect(FUNCTIONS_SQL).toContain(
        `REVOKE ALL ON FUNCTION ${rpc.sig} FROM readclient;`,
      )
      expect(MIGRATION_SQL).toContain(
        `REVOKE ALL ON FUNCTION ${rpc.sig} FROM readclient;`,
      )
      // Never grant saved_* RPCs to anon or authenticated.
      expect(GRANTS_SQL).not.toMatch(
        new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+${rpc.name}[^;]*(anon|authenticated)`, 'i'),
      )
      expect(MIGRATION_SQL).not.toMatch(
        new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+${rpc.name}[^;]*(anon|authenticated)`, 'i'),
      )
    }
  })

  it('registers matching RPC signatures in src/database-types.ts', () => {
    for (const rpc of SAVED_RPCS) {
      const marker = `"${rpc.name}":`
      const start = DB_TYPES_TS.indexOf(marker)
      expect(start).toBeGreaterThan(-1)
      const snippet = DB_TYPES_TS.slice(start, start + 260)
      for (const arg of rpc.args) {
        expect(snippet).toContain(`"${arg}"`)
      }
      expect(snippet).toContain('Returns: Json')
    }
  })

  it('encodes core security, conflict, consent, and outbox invariants in RPC bodies', () => {
    expect(TRIGGERS_SQL).toContain('BEFORE DELETE ON auth.users FOR EACH ROW')
    expect(TRIGGERS_SQL).toContain('private.cleanup_saved_for_deleted_user()')
    expect(MIGRATION_SQL).toContain('BEFORE DELETE ON auth.users FOR EACH ROW')
    expect(MIGRATION_SQL).toContain('private.cleanup_saved_for_deleted_user()')
    const cleanupSchema = extractFunctionBlock(
      FUNCTIONS_SQL,
      'cleanup_saved_for_deleted_user',
      'private',
    )
    const cleanupMigration = extractFunctionBlock(
      MIGRATION_SQL,
      'cleanup_saved_for_deleted_user',
      'private',
    )
    expect(cleanupMigration).toBe(cleanupSchema)
    expect(cleanupSchema).toContain('DELETE FROM private.saved_outbox')
    expect(cleanupSchema).toContain('DELETE FROM private.saved_items')
    expect(cleanupSchema).toContain('DELETE FROM private.saved_devices')
    expect(cleanupSchema).toContain('DELETE FROM private.saved_sources')
    expect(GRANTS_SQL).toContain(
      'REVOKE ALL ON FUNCTION private.cleanup_saved_for_deleted_user()\n  FROM PUBLIC, anon, authenticated, readclient, service_role;',
    )

    const statusFn = extractFunctionBlock(FUNCTIONS_SQL, 'saved_get_status')
    expect(statusFn).toContain("'authorized', false")
    expect(statusFn).toContain("'generation', NULL")
    expect(statusFn).toContain("'purgeStatus', NULL")
    expect(statusFn).toContain('v_device.generation = v_source.generation')
    expect(statusFn).toContain('v_device.binding_sha256 = p_binding_sha256')
    expect(statusFn).toContain("'purgeStatus', v_kind_purge_status")

    const manageFn = extractFunctionBlock(FUNCTIONS_SQL, 'saved_manage_connection')
    for (const action of ['connect', 'pause', 'resume', 'disconnect']) {
      expect(manageFn).toContain(`'${action}'`)
    }
    expect(manageFn).toContain("'owner_mismatch'")
    expect(manageFn).toContain("status = 'revoked'")
    expect(manageFn).toContain("'activeDeviceCount', v_active_devices")
    // Disconnect must NOT bump generation or write an outbox row.
    const disconnectIdx = manageFn.indexOf("ELSIF p_action = 'disconnect' THEN")
    const disconnectBlock = manageFn.slice(disconnectIdx)
    expect(disconnectBlock).not.toContain('generation = v_new_gen')
    expect(disconnectBlock).not.toContain('INSERT INTO private.saved_outbox')
    // Ownership must be verified before returning source_not_connected on pause/resume.
    const pauseIdx = manageFn.indexOf("ELSIF p_action = 'pause' THEN")
    expect(manageFn.indexOf("'owner_mismatch'", pauseIdx)).toBeLessThan(
      manageFn.indexOf("'source_not_connected'", pauseIdx),
    )
    const resumeIdx = manageFn.indexOf("ELSIF p_action = 'resume' THEN")
    expect(manageFn.indexOf("'owner_mismatch'", resumeIdx)).toBeLessThan(
      manageFn.indexOf("'source_not_connected'", resumeIdx),
    )

    const syncFn = extractFunctionBlock(FUNCTIONS_SQL, 'saved_apply_sync_batch')
    expect(syncFn).toContain('public.policy_account_is_blocked(p_owner_account_id, NULL)')
    expect(syncFn).toContain("'consent_denied'")
    expect(syncFn).toContain("'binding_mismatch'")
    expect(syncFn).toContain("'generation_mismatch'")
    expect(syncFn).toContain("'sequence_gap'")
    expect(syncFn).toContain("'already_acknowledged'")
    expect(syncFn).toContain("'stale_base_revision'")
    expect(syncFn).toContain("'stale_reconcile'")
    expect(syncFn).toContain("'removed_precedence'")
    expect(syncFn).toContain("'reconcile'")
    expect(syncFn).toContain("'unknown_field'")
    expect(syncFn).toContain("'rate_limited'")
    expect(syncFn).toContain("'retryAfterSeconds'")
    expect(syncFn).toContain('COALESCE(p_backfill_status, s.backfill_status)')
    expect(syncFn).toContain('INSERT INTO private.saved_outbox')
    expect(syncFn).toContain('v_source.generation <> p_generation')
    // Idempotent retry must execute before rate-limit window check.
    expect(syncFn.indexOf("'already_acknowledged'")).toBeLessThan(
      syncFn.indexOf("'rate_limited'"),
    )
    // Authenticate device, binding hash, and generation before exposing source state.
    const revokedIdx = syncFn.indexOf("'installation_revoked'")
    const bindingIdx = syncFn.indexOf("'binding_mismatch'")
    const genIdx = syncFn.indexOf("'generation_mismatch'")
    const disabledIdx = syncFn.indexOf("'source_disabled'")
    const pausedIdx = syncFn.indexOf("'source_paused'")
    expect(revokedIdx).toBeGreaterThan(-1)
    expect(revokedIdx).toBeLessThan(bindingIdx)
    expect(bindingIdx).toBeLessThan(genIdx)
    expect(genIdx).toBeLessThan(disabledIdx)
    expect(disabledIdx).toBeLessThan(pausedIdx)
    // Ensure generation is never included in the mismatch error payload.
    expect(syncFn).toContain("RETURN jsonb_build_object('ok', false, 'code', 'generation_mismatch');")

    const deleteFn = extractFunctionBlock(FUNCTIONS_SQL, 'saved_delete_data')
    expect(deleteFn).toContain("('like', 'bookmark', 'all')")
    expect(deleteFn).toContain('DELETE FROM private.saved_items')
    expect(deleteFn).toContain('DELETE FROM private.saved_outbox')
    expect(deleteFn.indexOf('DELETE FROM private.saved_outbox')).toBeLessThan(
      deleteFn.indexOf('INSERT INTO private.saved_outbox'),
    )
    expect(deleteFn).not.toContain("'deletedItems',\n")
    expect(deleteFn).toContain("status = 'revoked'")
    expect(deleteFn).toContain('write_revision = 0')
    expect(deleteFn).toContain('removal_revision = 0')
    expect(deleteFn).toContain('INSERT INTO private.saved_outbox')
    expect(deleteFn).toContain("'owner_mismatch'")
    const outboxInsertIdx = deleteFn.indexOf('INSERT INTO private.saved_outbox')
    const outboxInsertBlock = deleteFn.slice(outboxInsertIdx, deleteFn.indexOf('RETURNING id', outboxInsertIdx))
    expect(outboxInsertBlock).not.toContain('deletedItems')
    expect(outboxInsertBlock).not.toContain('revokedDevices')
    expect(outboxInsertBlock).not.toContain('tweet')
    expect(outboxInsertBlock).not.toContain('installation')
  })
})
