-- Private Saved collections (likes & bookmarks, v1).
-- Adds private.saved_sources, private.saved_devices, private.saved_items,
-- private.saved_outbox, secondary indexes, auth.users cleanup trigger,
-- service_role-only public.saved_* RPCs, and RLS + least-privilege grants.
-- Semantic search runtime is deferred to v2; schemas stay cleanly extensible.

CREATE SCHEMA IF NOT EXISTS private;

-- Private Saved collections (likes & bookmarks, v1).
-- Authoritative state stays in the unexposed `private` schema and is accessed
-- only through service_role-only `public.saved_*` RPCs. Semantic search runtime
-- is deferred to v2; these tables remain extensible without storing tweet text
-- or public corpus data.
CREATE TABLE IF NOT EXISTS private.saved_sources (
  owner_account_id text NOT NULL CHECK (owner_account_id ~ '^[0-9]{1,20}$'),
  kind text NOT NULL CHECK (kind IN ('like', 'bookmark')),
  owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  paused boolean NOT NULL DEFAULT false,
  generation bigint NOT NULL DEFAULT 1 CHECK (generation >= 1),
  write_revision bigint NOT NULL DEFAULT 0 CHECK (write_revision >= 0),
  removal_revision bigint NOT NULL DEFAULT 0 CHECK (removal_revision >= 0),
  last_synced_at timestamptz,
  last_observed_at timestamptz,
  backfill_status text NOT NULL DEFAULT 'idle'
    CHECK (backfill_status IN ('idle', 'in_progress', 'partial', 'complete', 'paused', 'error')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_account_id, kind),
  CHECK (removal_revision <= write_revision)
);
ALTER TABLE private.saved_sources OWNER TO postgres;

CREATE TABLE IF NOT EXISTS private.saved_devices (
  owner_account_id text NOT NULL CHECK (owner_account_id ~ '^[0-9]{1,20}$'),
  installation_id text NOT NULL CHECK (installation_id ~ '^[A-Za-z0-9._:-]{8,128}$'),
  kind text NOT NULL CHECK (kind IN ('like', 'bookmark')),
  generation bigint NOT NULL CHECK (generation >= 1),
  status text NOT NULL CHECK (status IN ('active', 'revoked')),
  binding_sha256 text NOT NULL CHECK (binding_sha256 ~ '^[0-9a-f]{64}$'),
  last_accepted_sequence bigint NOT NULL DEFAULT 0 CHECK (last_accepted_sequence >= 0),
  sync_window_started_at timestamptz,
  sync_window_batches integer NOT NULL DEFAULT 0 CHECK (sync_window_batches >= 0),
  sync_window_events integer NOT NULL DEFAULT 0 CHECK (sync_window_events >= 0),
  last_seen_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_account_id, installation_id, kind),
  FOREIGN KEY (owner_account_id, kind)
    REFERENCES private.saved_sources(owner_account_id, kind) ON DELETE CASCADE,
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))
);
ALTER TABLE private.saved_devices OWNER TO postgres;

CREATE TABLE IF NOT EXISTS private.saved_items (
  owner_account_id text NOT NULL CHECK (owner_account_id ~ '^[0-9]{1,20}$'),
  kind text NOT NULL CHECK (kind IN ('like', 'bookmark')),
  tweet_id text NOT NULL CHECK (tweet_id ~ '^[1-9][0-9]{0,19}$'),
  state text NOT NULL CHECK (state IN ('present', 'removed')),
  provenance text NOT NULL DEFAULT 'stream'
    CHECK (provenance IN ('stream', 'reconcile', 'archive', 'manual')),
  saved_at timestamptz,
  observed_at timestamptz NOT NULL,
  removed_at timestamptz,
  source_position integer CHECK (source_position IS NULL OR source_position >= 0),
  generation bigint NOT NULL CHECK (generation >= 1),
  revision bigint NOT NULL CHECK (revision >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_account_id, kind, tweet_id),
  FOREIGN KEY (owner_account_id, kind)
    REFERENCES private.saved_sources(owner_account_id, kind) ON DELETE CASCADE
);
ALTER TABLE private.saved_items OWNER TO postgres;

CREATE TABLE IF NOT EXISTS private.saved_outbox (
  id bigserial PRIMARY KEY,
  owner_account_id text NOT NULL CHECK (owner_account_id ~ '^[0-9]{1,20}$'),
  kind text NOT NULL CHECK (kind IN ('like', 'bookmark')),
  generation bigint NOT NULL CHECK (generation >= 1),
  revision bigint NOT NULL CHECK (revision >= 0),
  has_removal boolean NOT NULL DEFAULT false,
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  delivery_state text NOT NULL DEFAULT 'pending'
    CHECK (delivery_state IN ('pending', 'delivered', 'expired')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
ALTER TABLE private.saved_outbox OWNER TO postgres;

-- Ensure rate-limit columns exist if an earlier draft of this migration was applied locally.
ALTER TABLE private.saved_devices
  ADD COLUMN IF NOT EXISTS sync_window_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS sync_window_batches integer NOT NULL DEFAULT 0 CHECK (sync_window_batches >= 0),
  ADD COLUMN IF NOT EXISTS sync_window_events integer NOT NULL DEFAULT 0 CHECK (sync_window_events >= 0);

-- Drop superseded function overloads before creating updated signatures.
DROP FUNCTION IF EXISTS public.saved_get_status(text, text);
DROP FUNCTION IF EXISTS public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb);

-- Private Saved collections (likes & bookmarks, v1).
CREATE INDEX IF NOT EXISTS saved_sources_owner_user_idx
  ON private.saved_sources (owner_user_id);
CREATE INDEX IF NOT EXISTS saved_devices_active_source_idx
  ON private.saved_devices (owner_account_id, kind, generation)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS saved_items_owner_kind_state_updated_idx
  ON private.saved_items (owner_account_id, kind, state, updated_at DESC);
CREATE INDEX IF NOT EXISTS saved_items_owner_kind_revision_idx
  ON private.saved_items (owner_account_id, kind, revision DESC);
CREATE INDEX IF NOT EXISTS saved_outbox_pending_idx
  ON private.saved_outbox (delivery_state, created_at, id)
  WHERE delivery_state = 'pending';
CREATE INDEX IF NOT EXISTS saved_outbox_owner_kind_gen_rev_idx
  ON private.saved_outbox (owner_account_id, kind, generation, revision);

-- ============================================================================
-- Private Saved collections (likes & bookmarks, v1).
-- Narrow service_role-only RPCs over private.saved_* tables.
-- Semantic search runtime is deferred to v2; shapes stay cleanly extensible.
-- ============================================================================

CREATE OR REPLACE FUNCTION private.cleanup_saved_for_deleted_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- BEFORE DELETE runs while private.saved_sources still maps OLD.id -> owner_account_id,
  -- allowing full purge of private.saved_outbox (which has no FK to saved_sources).
  DELETE FROM private.saved_outbox AS o
  USING private.saved_sources AS s
  WHERE s.owner_user_id = OLD.id
    AND o.owner_account_id = s.owner_account_id
    AND o.kind = s.kind;

  DELETE FROM private.saved_items AS i
  USING private.saved_sources AS s
  WHERE s.owner_user_id = OLD.id
    AND i.owner_account_id = s.owner_account_id
    AND i.kind = s.kind;

  DELETE FROM private.saved_devices AS d
  USING private.saved_sources AS s
  WHERE s.owner_user_id = OLD.id
    AND d.owner_account_id = s.owner_account_id
    AND d.kind = s.kind;

  DELETE FROM private.saved_sources AS s
  WHERE s.owner_user_id = OLD.id;

  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.saved_get_status(
  p_owner_account_id text,
  p_installation_id text DEFAULT NULL,
  p_binding_sha256 text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kind text;
  v_source private.saved_sources;
  v_device private.saved_devices;
  v_active_devices integer;
  v_has_pending_purge boolean;
  v_latest_purge_state text;
  v_kind_purge_status text;
  v_top_purge_status text := 'none';
  v_any_pending_purge boolean := false;
  v_any_complete_purge boolean := false;
  v_sources jsonb := '{}'::jsonb;
  v_any_authorized boolean := false;
  v_any_revoked boolean := false;
  v_installation_status text := NULL;
  v_binding_ok boolean;
BEGIN
  IF p_owner_account_id IS NULL OR p_owner_account_id !~ '^[0-9]{1,20}$' THEN
    RAISE EXCEPTION 'Invalid owner account id' USING ERRCODE = '22023';
  END IF;

  v_binding_ok := (
    p_binding_sha256 IS NOT NULL
    AND p_binding_sha256 ~ '^[0-9a-f]{64}$'
  );

  FOREACH v_kind IN ARRAY ARRAY['like', 'bookmark'] LOOP
    v_source := NULL;
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = v_kind;

    SELECT EXISTS (
      SELECT 1
      FROM private.saved_outbox AS o
      WHERE o.owner_account_id = p_owner_account_id
        AND o.kind = v_kind
        AND o.payload->>'action' = 'delete_data'
        AND o.delivery_state = 'pending'
    ) INTO v_has_pending_purge;

    IF v_has_pending_purge THEN
      v_kind_purge_status := 'pending';
    ELSE
      v_latest_purge_state := NULL;
      SELECT o.delivery_state INTO v_latest_purge_state
      FROM private.saved_outbox AS o
      WHERE o.owner_account_id = p_owner_account_id
        AND o.kind = v_kind
        AND o.payload->>'action' = 'delete_data'
      ORDER BY o.id DESC
      LIMIT 1;

      IF v_latest_purge_state = 'delivered'
         AND NOT EXISTS (
           SELECT 1
           FROM private.saved_items AS i
           WHERE i.owner_account_id = p_owner_account_id
             AND i.kind = v_kind
         ) THEN
        v_kind_purge_status := 'complete';
      ELSE
        v_kind_purge_status := 'none';
      END IF;
    END IF;

    IF p_installation_id IS NULL THEN
      IF v_kind_purge_status = 'pending' THEN
        v_any_pending_purge := true;
      ELSIF v_kind_purge_status = 'complete' THEN
        v_any_complete_purge := true;
      END IF;

      IF v_source.owner_account_id IS NOT NULL THEN
        SELECT count(*)::integer INTO v_active_devices
        FROM private.saved_devices AS d
        WHERE d.owner_account_id = p_owner_account_id
          AND d.kind = v_kind
          AND d.status = 'active'
          AND d.generation = v_source.generation;

        v_sources := jsonb_set(
          v_sources,
          ARRAY[v_kind],
          jsonb_build_object(
            'authorized', true,
            'status', NULL,
            'enabled', v_source.enabled,
            'paused', v_source.paused,
            'generation', v_source.generation,
            'writeRevision', v_source.write_revision,
            'removalRevision', v_source.removal_revision,
            'lastAcceptedSequence', NULL,
            'lastSyncedAt', v_source.last_synced_at,
            'lastObservedAt', v_source.last_observed_at,
            'backfillStatus', v_source.backfill_status,
            'purgeStatus', v_kind_purge_status,
            'updatedAt', v_source.updated_at,
            'activeDeviceCount', v_active_devices
          )
        );
      ELSE
        v_sources := jsonb_set(
          v_sources,
          ARRAY[v_kind],
          jsonb_build_object(
            'authorized', true,
            'status', NULL,
            'enabled', false,
            'paused', false,
            'generation', 1,
            'writeRevision', 0,
            'removalRevision', 0,
            'lastAcceptedSequence', NULL,
            'lastSyncedAt', NULL,
            'lastObservedAt', NULL,
            'backfillStatus', 'idle',
            'purgeStatus', v_kind_purge_status,
            'updatedAt', NULL,
            'activeDeviceCount', 0
          )
        );
      END IF;
    ELSE
      v_device := NULL;
      SELECT d.* INTO v_device
      FROM private.saved_devices AS d
      WHERE d.owner_account_id = p_owner_account_id
        AND d.installation_id = p_installation_id
        AND d.kind = v_kind;

      -- Require active device, matching generation, enabled source, AND matching binding_sha256.
      IF v_source.owner_account_id IS NOT NULL
         AND v_source.enabled IS TRUE
         AND v_device.installation_id IS NOT NULL
         AND v_device.status = 'active'
         AND v_device.generation = v_source.generation
         AND v_binding_ok
         AND v_device.binding_sha256 = p_binding_sha256 THEN
        v_any_authorized := true;
        IF v_kind_purge_status = 'pending' THEN
          v_any_pending_purge := true;
        ELSIF v_kind_purge_status = 'complete' THEN
          v_any_complete_purge := true;
        END IF;

        v_sources := jsonb_set(
          v_sources,
          ARRAY[v_kind],
          jsonb_build_object(
            'authorized', true,
            'status', 'active',
            'enabled', v_source.enabled,
            'paused', v_source.paused,
            'generation', v_source.generation,
            'writeRevision', v_source.write_revision,
            'removalRevision', v_source.removal_revision,
            'lastAcceptedSequence', v_device.last_accepted_sequence,
            'lastSyncedAt', v_source.last_synced_at,
            'lastObservedAt', v_source.last_observed_at,
            'backfillStatus', v_source.backfill_status,
            'purgeStatus', v_kind_purge_status,
            'updatedAt', v_source.updated_at,
            'activeDeviceCount', NULL
          )
        );
      ELSE
        IF v_device.installation_id IS NOT NULL THEN
          v_any_revoked := true;
        END IF;
        -- Never expose current generation, checkpoints, or purge state to revoked/stale/unmatched callers.
        v_sources := jsonb_set(
          v_sources,
          ARRAY[v_kind],
          jsonb_build_object(
            'authorized', false,
            'status', CASE WHEN v_device.installation_id IS NOT NULL THEN 'revoked' ELSE 'unregistered' END,
            'enabled', NULL,
            'paused', NULL,
            'generation', NULL,
            'writeRevision', NULL,
            'removalRevision', NULL,
            'lastAcceptedSequence', NULL,
            'lastSyncedAt', NULL,
            'lastObservedAt', NULL,
            'backfillStatus', NULL,
            'purgeStatus', NULL,
            'updatedAt', NULL,
            'activeDeviceCount', NULL
          )
        );
      END IF;
    END IF;
  END LOOP;

  IF p_installation_id IS NOT NULL THEN
    v_installation_status := CASE
      WHEN v_any_authorized THEN 'active'
      WHEN v_any_revoked THEN 'revoked'
      ELSE 'unregistered'
    END;
    v_top_purge_status := CASE
      WHEN NOT v_any_authorized THEN NULL
      WHEN v_any_pending_purge THEN 'pending'
      WHEN v_any_complete_purge THEN 'complete'
      ELSE 'none'
    END;
  ELSE
    v_top_purge_status := CASE
      WHEN v_any_pending_purge THEN 'pending'
      WHEN v_any_complete_purge THEN 'complete'
      ELSE 'none'
    END;
  END IF;

  RETURN jsonb_build_object(
    'authorized', CASE WHEN p_installation_id IS NULL THEN true ELSE v_any_authorized END,
    'installationStatus', v_installation_status,
    'purgeStatus', v_top_purge_status,
    'sources', v_sources
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.saved_manage_connection(
  p_owner_user_id uuid,
  p_owner_account_id text,
  p_kind text,
  p_action text,
  p_installation_id text DEFAULT NULL,
  p_binding_sha256 text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source private.saved_sources;
  v_device private.saved_devices;
  v_revoked_count integer := 0;
  v_active_devices integer := 0;
  v_installation_json jsonb := NULL;
BEGIN
  IF p_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid owner user id' USING ERRCODE = '22023';
  END IF;
  IF p_owner_account_id IS NULL OR p_owner_account_id !~ '^[0-9]{1,20}$' THEN
    RAISE EXCEPTION 'Invalid owner account id' USING ERRCODE = '22023';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('like', 'bookmark') THEN
    RAISE EXCEPTION 'Invalid saved kind' USING ERRCODE = '22023';
  END IF;
  IF p_action IS NULL OR p_action NOT IN ('connect', 'pause', 'resume', 'disconnect') THEN
    RAISE EXCEPTION 'Invalid connection action' USING ERRCODE = '22023';
  END IF;

  IF p_action = 'connect' AND p_installation_id IS NOT NULL THEN
    IF p_installation_id !~ '^[A-Za-z0-9._:-]{8,128}$'
       OR p_binding_sha256 IS NULL
       OR p_binding_sha256 !~ '^[0-9a-f]{64}$' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_installation');
    END IF;
  END IF;

  IF p_action = 'connect' THEN
    INSERT INTO private.saved_sources (
      owner_account_id, kind, owner_user_id, enabled, paused,
      generation, write_revision, removal_revision, backfill_status, updated_at
    ) VALUES (
      p_owner_account_id, p_kind, p_owner_user_id, true, false,
      1, 0, 0,
      CASE WHEN p_installation_id IS NOT NULL THEN 'in_progress' ELSE 'idle' END,
      now()
    )
    ON CONFLICT (owner_account_id, kind) DO NOTHING;

    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    FOR UPDATE;

    IF v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'owner_mismatch');
    END IF;

    IF p_installation_id IS NOT NULL THEN
      SELECT d.* INTO v_device
      FROM private.saved_devices AS d
      WHERE d.owner_account_id = p_owner_account_id
        AND d.installation_id = p_installation_id
        AND d.kind = p_kind
      FOR UPDATE;

      IF v_device.installation_id IS NOT NULL
         AND v_device.status = 'active'
         AND v_device.generation = v_source.generation
         AND v_device.binding_sha256 = p_binding_sha256 THEN
        UPDATE private.saved_devices AS d
        SET last_seen_at = now()
        WHERE d.owner_account_id = p_owner_account_id
          AND d.installation_id = p_installation_id
          AND d.kind = p_kind
        RETURNING d.* INTO v_device;
      ELSE
        INSERT INTO private.saved_devices (
          owner_account_id, installation_id, kind, generation, status,
          binding_sha256, last_accepted_sequence, last_seen_at, revoked_at, created_at
        ) VALUES (
          p_owner_account_id, p_installation_id, p_kind, v_source.generation, 'active',
          p_binding_sha256, 0, now(), NULL, now()
        )
        ON CONFLICT (owner_account_id, installation_id, kind) DO UPDATE
        SET
          generation = EXCLUDED.generation,
          status = 'active',
          binding_sha256 = EXCLUDED.binding_sha256,
          last_accepted_sequence = 0,
          last_seen_at = now(),
          revoked_at = NULL
        RETURNING * INTO v_device;
      END IF;

      v_installation_json := jsonb_build_object(
        'id', v_device.installation_id,
        'status', v_device.status,
        'authorized', true,
        'generation', v_device.generation,
        'lastAcceptedSequence', v_device.last_accepted_sequence
      );
    END IF;

    SELECT count(*)::integer INTO v_active_devices
    FROM private.saved_devices AS d
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = p_kind
      AND d.status = 'active'
      AND d.generation = v_source.generation;

    -- Do not mark backfill_status 'in_progress' when zero active devices are registered.
    UPDATE private.saved_sources AS s
    SET
      enabled = true,
      paused = false,
      backfill_status = CASE
        WHEN s.backfill_status = 'complete' THEN 'complete'
        WHEN v_active_devices > 0 THEN 'in_progress'
        ELSE 'idle'
      END,
      updated_at = now()
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    RETURNING s.* INTO v_source;

  ELSIF p_action = 'pause' THEN
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    FOR UPDATE;

    IF v_source.owner_account_id IS NOT NULL
       AND v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'owner_mismatch');
    END IF;
    IF v_source.owner_account_id IS NULL OR v_source.enabled IS FALSE THEN
      RETURN jsonb_build_object('ok', false, 'code', 'source_not_connected');
    END IF;

    UPDATE private.saved_sources AS s
    SET
      paused = true,
      backfill_status = CASE
        WHEN s.backfill_status = 'in_progress' THEN 'paused'
        ELSE s.backfill_status
      END,
      updated_at = now()
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    RETURNING s.* INTO v_source;

    SELECT count(*)::integer INTO v_active_devices
    FROM private.saved_devices AS d
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = p_kind
      AND d.status = 'active'
      AND d.generation = v_source.generation;

  ELSIF p_action = 'resume' THEN
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    FOR UPDATE;

    IF v_source.owner_account_id IS NOT NULL
       AND v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'owner_mismatch');
    END IF;
    IF v_source.owner_account_id IS NULL OR v_source.enabled IS FALSE THEN
      RETURN jsonb_build_object('ok', false, 'code', 'source_not_connected');
    END IF;

    SELECT count(*)::integer INTO v_active_devices
    FROM private.saved_devices AS d
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = p_kind
      AND d.status = 'active'
      AND d.generation = v_source.generation;

    UPDATE private.saved_sources AS s
    SET
      paused = false,
      backfill_status = CASE
        WHEN s.backfill_status = 'paused' AND v_active_devices > 0 THEN 'in_progress'
        WHEN s.backfill_status = 'paused' THEN 'idle'
        ELSE s.backfill_status
      END,
      updated_at = now()
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    RETURNING s.* INTO v_source;

  ELSIF p_action = 'disconnect' THEN
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    FOR UPDATE;

    IF v_source.owner_account_id IS NULL THEN
      RETURN jsonb_build_object(
        'ok', true,
        'action', 'disconnect',
        'kind', p_kind,
        'enabled', false,
        'paused', false,
        'generation', 1,
        'writeRevision', 0,
        'removalRevision', 0,
        'backfillStatus', 'idle',
        'activeDeviceCount', 0,
        'installation', NULL,
        'revokedDeviceCount', 0,
        'updatedAt', now()
      );
    END IF;
    IF v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'owner_mismatch');
    END IF;

    -- Disconnect revokes installations WITHOUT bumping generation or revisions,
    -- so retained bookmarks/likes remain readable on reconnect. Only saved_delete_data
    -- advances generation.
    UPDATE private.saved_sources AS s
    SET
      enabled = false,
      paused = false,
      backfill_status = 'idle',
      updated_at = now()
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = p_kind
    RETURNING s.* INTO v_source;

    UPDATE private.saved_devices AS d
    SET
      status = 'revoked',
      revoked_at = now()
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = p_kind
      AND d.status = 'active';
    GET DIAGNOSTICS v_revoked_count = ROW_COUNT;

    v_active_devices := 0;

    IF p_installation_id IS NOT NULL THEN
      SELECT d.* INTO v_device
      FROM private.saved_devices AS d
      WHERE d.owner_account_id = p_owner_account_id
        AND d.installation_id = p_installation_id
        AND d.kind = p_kind;

      IF v_device.installation_id IS NOT NULL THEN
        v_installation_json := jsonb_build_object(
          'id', v_device.installation_id,
          'status', v_device.status,
          'authorized', false,
          'generation', v_device.generation,
          'lastAcceptedSequence', v_device.last_accepted_sequence
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'action', p_action,
    'kind', p_kind,
    'enabled', v_source.enabled,
    'paused', v_source.paused,
    'generation', v_source.generation,
    'writeRevision', v_source.write_revision,
    'removalRevision', v_source.removal_revision,
    'backfillStatus', v_source.backfill_status,
    'activeDeviceCount', v_active_devices,
    'installation', v_installation_json,
    'revokedDeviceCount', v_revoked_count,
    'updatedAt', v_source.updated_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.saved_apply_sync_batch(
  p_owner_account_id text,
  p_kind text,
  p_generation bigint,
  p_installation_id text,
  p_binding_sha256 text,
  p_events jsonb,
  p_backfill_status text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source private.saved_sources;
  v_device private.saved_devices;
  v_event jsonb;
  v_batch_len integer;
  v_first_seq bigint;
  v_last_seq bigint;
  v_prev_seq bigint;
  v_seq bigint;
  v_seq_text text;
  v_base_rev_text text;
  v_base_rev bigint;
  v_op text;
  v_tweet_id text;
  v_observed_text text;
  v_observed_at timestamptz;
  v_saved_text text;
  v_saved_at timestamptz;
  v_pos_text text;
  v_position integer;
  v_is_reconcile boolean;
  v_has_unknown_key boolean;
  v_item private.saved_items;
  v_batch_revision bigint;
  v_new_write_revision bigint;
  v_new_removal_revision bigint;
  v_has_removal boolean := false;
  v_applied_count integer := 0;
  v_stale_count integer := 0;
  v_rejected_count integer := 0;
  v_outcomes jsonb := '[]'::jsonb;
  v_applied_events jsonb := '[]'::jsonb;
  v_max_observed_at timestamptz := NULL;
  v_new_state text;
  v_new_saved_at timestamptz;
  v_new_removed_at timestamptz;
  v_new_observed_at timestamptz;
  v_new_position integer;
  v_new_provenance text;
  v_ts_valid boolean;
  v_idx integer;
  v_win_start timestamptz;
  v_win_batches integer;
  v_win_events integer;
  v_retry_after integer;
  v_rate_window constant interval := interval '60 seconds';
  v_max_batches_per_window constant integer := 60;
  v_max_events_per_window constant integer := 10000;
  v_min_ts constant timestamptz := '2000-01-01T00:00:00Z'::timestamptz;
  v_max_ts constant timestamptz := '2100-01-01T00:00:00Z'::timestamptz;
  v_iso_pattern constant text := '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$';
BEGIN
  IF p_owner_account_id IS NULL OR p_owner_account_id !~ '^[0-9]{1,20}$'
     OR p_kind IS NULL OR p_kind NOT IN ('like', 'bookmark')
     OR p_generation IS NULL OR p_generation < 1
     OR p_installation_id IS NULL OR p_installation_id !~ '^[A-Za-z0-9._:-]{8,128}$'
     OR p_binding_sha256 IS NULL OR p_binding_sha256 !~ '^[0-9a-f]{64}$'
     OR (p_backfill_status IS NOT NULL AND p_backfill_status NOT IN ('in_progress', 'partial', 'complete'))
     OR p_events IS NULL OR jsonb_typeof(p_events) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
  END IF;

  v_batch_len := jsonb_array_length(p_events);
  IF v_batch_len < 1 OR v_batch_len > 500 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
  END IF;

  SELECT s.* INTO v_source
  FROM private.saved_sources AS s
  WHERE s.owner_account_id = p_owner_account_id
    AND s.kind = p_kind
  FOR UPDATE;

  SELECT d.* INTO v_device
  FROM private.saved_devices AS d
  WHERE d.owner_account_id = p_owner_account_id
    AND d.installation_id = p_installation_id
    AND d.kind = p_kind
  FOR UPDATE;

  -- Authenticate installation, binding hash, and generation before exposing source state.
  IF v_device.installation_id IS NULL OR v_device.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'installation_revoked');
  END IF;
  IF v_device.binding_sha256 IS DISTINCT FROM p_binding_sha256 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'binding_mismatch');
  END IF;
  -- Never leak current generation on mismatch.
  IF v_source.owner_account_id IS NULL
     OR v_source.generation <> p_generation
     OR v_device.generation <> p_generation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'generation_mismatch');
  END IF;

  IF v_source.enabled IS FALSE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'source_disabled');
  END IF;
  IF v_source.paused IS TRUE THEN
    RETURN jsonb_build_object('ok', false, 'code', 'source_paused');
  END IF;

  -- Consent enforcement at write boundary.
  IF public.policy_account_is_blocked(p_owner_account_id, NULL) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'consent_denied');
  END IF;

  -- First pass: verify batch elements are objects with contiguous ascending sequences.
  v_prev_seq := NULL;
  FOR v_idx IN 0 .. v_batch_len - 1 LOOP
    v_event := p_events->v_idx;
    IF jsonb_typeof(v_event) <> 'object'
       OR jsonb_typeof(v_event->'sequence') <> 'number' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
    END IF;
    v_seq_text := v_event->>'sequence';
    IF v_seq_text !~ '^[1-9][0-9]{0,18}$' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
    END IF;
    BEGIN
      v_seq := v_seq_text::bigint;
    EXCEPTION WHEN others THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
    END;
    IF v_idx = 0 THEN
      v_first_seq := v_seq;
    ELSIF v_seq <> v_prev_seq + 1 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'invalid_batch');
    END IF;
    v_prev_seq := v_seq;
    v_last_seq := v_seq;
  END LOOP;

  -- Idempotent retry: entire batch already acknowledged (excluded from rate limiting).
  IF v_last_seq <= v_device.last_accepted_sequence THEN
    FOR v_idx IN 0 .. v_batch_len - 1 LOOP
      v_event := p_events->v_idx;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', (v_event->>'sequence')::bigint,
        'tweetId', CASE WHEN jsonb_typeof(v_event->'tweetId') = 'string' THEN v_event->>'tweetId' ELSE NULL END,
        'status', 'stale_ignored',
        'reason', 'already_acknowledged',
        'itemRevision', NULL
      ));
    END LOOP;

    RETURN jsonb_build_object(
      'ok', true,
      'idempotent', true,
      'generation', v_source.generation,
      'kind', p_kind,
      'nextSequence', v_device.last_accepted_sequence + 1,
      'writeRevision', v_source.write_revision,
      'removalRevision', v_source.removal_revision,
      'backfillStatus', v_source.backfill_status,
      'appliedCount', 0,
      'staleCount', v_batch_len,
      'rejectedCount', 0,
      'outcomes', v_outcomes
    );
  END IF;

  -- Sequence gap: reject without mutating state and return expected checkpoint.
  IF v_first_seq > v_device.last_accepted_sequence + 1 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'sequence_gap',
      'expectedSequence', v_device.last_accepted_sequence + 1
    );
  END IF;

  -- Durable per-(owner, kind, installation) 60-second sync throttling.
  IF v_device.sync_window_started_at IS NULL
     OR v_device.sync_window_started_at <= now() - v_rate_window THEN
    v_win_start := now();
    v_win_batches := 0;
    v_win_events := 0;
  ELSE
    v_win_start := v_device.sync_window_started_at;
    v_win_batches := v_device.sync_window_batches;
    v_win_events := v_device.sync_window_events;
  END IF;

  IF v_win_batches + 1 > v_max_batches_per_window
     OR v_win_events + v_batch_len > v_max_events_per_window THEN
    v_retry_after := GREATEST(
      1,
      CEIL(EXTRACT(EPOCH FROM ((v_win_start + v_rate_window) - now())))::integer
    );
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'rate_limited',
      'retryAfterSeconds', v_retry_after
    );
  END IF;

  v_batch_revision := v_source.write_revision + 1;
  v_new_write_revision := v_source.write_revision;
  v_new_removal_revision := v_source.removal_revision;

  -- Second pass: validate and apply each event independently.
  FOR v_idx IN 0 .. v_batch_len - 1 LOOP
    v_event := p_events->v_idx;
    v_seq := (v_event->>'sequence')::bigint;
    v_tweet_id := CASE WHEN jsonb_typeof(v_event->'tweetId') = 'string' THEN v_event->>'tweetId' ELSE NULL END;

    -- Partial overlap with already-acknowledged prefix.
    IF v_seq <= v_device.last_accepted_sequence THEN
      v_stale_count := v_stale_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq,
        'tweetId', v_tweet_id,
        'status', 'stale_ignored',
        'reason', 'already_acknowledged',
        'itemRevision', NULL
      ));
      CONTINUE;
    END IF;

    -- Reject unknown keys.
    SELECT EXISTS (
      SELECT 1
      FROM jsonb_object_keys(v_event) AS k
      WHERE k NOT IN (
        'sequence', 'baseRevision', 'operation', 'tweetId',
        'observedAt', 'savedAt', 'position', 'reconcile'
      )
    ) INTO v_has_unknown_key;
    IF v_has_unknown_key THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'unknown_field', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;

    -- Validate tweetId (canonical positive UInt64 decimal string).
    IF v_tweet_id IS NULL OR v_tweet_id !~ '^[1-9][0-9]{0,19}$'
       OR v_tweet_id::numeric > 18446744073709551615::numeric THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'invalid_tweet_id', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;

    -- Validate operation.
    IF jsonb_typeof(v_event->'operation') <> 'string'
       OR (v_event->>'operation') NOT IN ('add', 'remove', 'observe', 'reconcile') THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'invalid_operation', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;
    v_op := v_event->>'operation';

    -- Validate optional reconcile boolean.
    IF v_event ? 'reconcile' AND jsonb_typeof(v_event->'reconcile') NOT IN ('boolean', 'null') THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'invalid_reconcile', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;
    v_is_reconcile := (v_op = 'reconcile') OR COALESCE((v_event->>'reconcile')::boolean, false);

    -- Validate baseRevision (non-negative integer or null).
    v_base_rev := NULL;
    IF v_event ? 'baseRevision' AND jsonb_typeof(v_event->'baseRevision') <> 'null' THEN
      IF jsonb_typeof(v_event->'baseRevision') <> 'number' THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
      v_base_rev_text := v_event->>'baseRevision';
      IF v_base_rev_text !~ '^[0-9]{1,19}$' THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
      BEGIN
        v_base_rev := v_base_rev_text::bigint;
      EXCEPTION WHEN others THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', NULL
        ));
        CONTINUE;
      END;
    END IF;

    -- Validate required observedAt timestamp.
    v_observed_at := NULL;
    v_ts_valid := false;
    IF jsonb_typeof(v_event->'observedAt') = 'string' THEN
      v_observed_text := v_event->>'observedAt';
      IF v_observed_text ~ v_iso_pattern THEN
        BEGIN
          v_observed_at := v_observed_text::timestamptz;
          v_ts_valid := (v_observed_at >= v_min_ts AND v_observed_at <= v_max_ts);
        EXCEPTION WHEN others THEN
          v_ts_valid := false;
        END;
      END IF;
    END IF;
    IF NOT v_ts_valid THEN
      v_rejected_count := v_rejected_count + 1;
      v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
        'sequence', v_seq, 'tweetId', v_tweet_id,
        'status', 'rejected', 'reason', 'invalid_timestamp', 'itemRevision', NULL
      ));
      CONTINUE;
    END IF;

    -- Validate nullable savedAt timestamp (never substitute observedAt).
    v_saved_at := NULL;
    IF v_event ? 'savedAt' AND jsonb_typeof(v_event->'savedAt') <> 'null' THEN
      v_ts_valid := false;
      IF jsonb_typeof(v_event->'savedAt') = 'string' THEN
        v_saved_text := v_event->>'savedAt';
        IF v_saved_text ~ v_iso_pattern THEN
          BEGIN
            v_saved_at := v_saved_text::timestamptz;
            v_ts_valid := (v_saved_at >= v_min_ts AND v_saved_at <= v_max_ts);
          EXCEPTION WHEN others THEN
            v_ts_valid := false;
          END;
        END IF;
      END IF;
      IF NOT v_ts_valid THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_timestamp', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
    END IF;

    -- Validate nullable position (non-negative 32-bit integer).
    v_position := NULL;
    IF v_event ? 'position' AND jsonb_typeof(v_event->'position') <> 'null' THEN
      IF jsonb_typeof(v_event->'position') <> 'number' THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_position', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
      v_pos_text := v_event->>'position';
      IF v_pos_text !~ '^[0-9]{1,10}$' OR v_pos_text::numeric > 2147483647::numeric THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_position', 'itemRevision', NULL
        ));
        CONTINUE;
      END IF;
      v_position := v_pos_text::integer;
    END IF;

    IF v_max_observed_at IS NULL OR v_observed_at > v_max_observed_at THEN
      v_max_observed_at := v_observed_at;
    END IF;

    -- Per-item lookup and conflict check against saved_items.revision.
    v_item := NULL;
    SELECT i.* INTO v_item
    FROM private.saved_items AS i
    WHERE i.owner_account_id = p_owner_account_id
      AND i.kind = p_kind
      AND i.tweet_id = v_tweet_id
    FOR UPDATE;

    IF v_item.tweet_id IS NULL THEN
      IF v_base_rev IS NOT NULL AND v_base_rev > 0 THEN
        v_rejected_count := v_rejected_count + 1;
        v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
          'sequence', v_seq, 'tweetId', v_tweet_id,
          'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', 0
        ));
        CONTINUE;
      END IF;

      IF v_op = 'remove' THEN
        v_new_state := 'removed';
        v_new_saved_at := NULL;
        v_new_removed_at := COALESCE(v_saved_at, v_observed_at);
        v_has_removal := true;
      ELSE
        v_new_state := 'present';
        v_new_saved_at := v_saved_at;
        v_new_removed_at := NULL;
      END IF;
      v_new_observed_at := v_observed_at;
      v_new_position := v_position;
      v_new_provenance := CASE WHEN v_is_reconcile THEN 'reconcile' ELSE 'stream' END;

      INSERT INTO private.saved_items (
        owner_account_id, kind, tweet_id, state, provenance,
        saved_at, observed_at, removed_at, source_position,
        generation, revision, updated_at
      ) VALUES (
        p_owner_account_id, p_kind, v_tweet_id, v_new_state, v_new_provenance,
        v_new_saved_at, v_new_observed_at, v_new_removed_at, v_new_position,
        v_source.generation, v_batch_revision, now()
      );
    ELSE
      -- Check per-item baseRevision for ALL operations including reconcile
      -- (allow same-batch sequential writes).
      IF v_item.revision <> v_batch_revision THEN
        IF v_base_rev IS NULL THEN
          IF v_is_reconcile THEN
            v_stale_count := v_stale_count + 1;
            v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
              'sequence', v_seq, 'tweetId', v_tweet_id,
              'status', 'stale_ignored', 'reason', 'stale_reconcile', 'itemRevision', v_item.revision
            ));
            CONTINUE;
          END IF;
        ELSIF v_base_rev < v_item.revision THEN
          v_stale_count := v_stale_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'stale_ignored',
            'reason', CASE WHEN v_is_reconcile THEN 'stale_reconcile' ELSE 'stale_base_revision' END,
            'itemRevision', v_item.revision
          ));
          CONTINUE;
        ELSIF v_base_rev > v_item.revision THEN
          v_rejected_count := v_rejected_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'rejected', 'reason', 'invalid_base_revision', 'itemRevision', v_item.revision
          ));
          CONTINUE;
        END IF;
      END IF;

      IF v_item.state = 'removed' THEN
        IF v_op = 'remove' THEN
          v_stale_count := v_stale_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'stale_ignored', 'reason', 'already_removed', 'itemRevision', v_item.revision
          ));
          CONTINUE;
        ELSIF v_is_reconcile THEN
          -- Stale reconcile must NEVER resurrect a newer removal: require strictly newer observed_at.
          IF (v_item.removed_at IS NOT NULL AND v_observed_at <= v_item.removed_at)
             OR (v_item.removed_at IS NULL AND v_observed_at <= v_item.observed_at) THEN
            v_stale_count := v_stale_count + 1;
            v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
              'sequence', v_seq, 'tweetId', v_tweet_id,
              'status', 'stale_ignored', 'reason', 'stale_reconcile', 'itemRevision', v_item.revision
            ));
            CONTINUE;
          END IF;
        ELSIF v_op = 'observe' THEN
          v_stale_count := v_stale_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'stale_ignored', 'reason', 'removed_precedence', 'itemRevision', v_item.revision
          ));
          CONTINUE;
        ELSIF v_op = 'add'
              AND NOT (v_saved_at IS NOT NULL AND (v_item.removed_at IS NULL OR v_saved_at > v_item.removed_at)) THEN
          v_stale_count := v_stale_count + 1;
          v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
            'sequence', v_seq, 'tweetId', v_tweet_id,
            'status', 'stale_ignored', 'reason', 'removed_precedence', 'itemRevision', v_item.revision
          ));
          CONTINUE;
        END IF;

        -- Restore via newer confirmed add or strictly newer reconcile.
        v_new_state := 'present';
        v_new_saved_at := COALESCE(v_saved_at, v_item.saved_at);
        v_new_removed_at := NULL;
        v_new_observed_at := GREATEST(v_item.observed_at, v_observed_at);
        v_new_position := COALESCE(v_position, v_item.source_position);
        v_new_provenance := CASE WHEN v_is_reconcile THEN 'reconcile' ELSE 'stream' END;
      ELSE
        -- Currently present.
        IF v_op = 'remove' THEN
          v_new_state := 'removed';
          v_new_saved_at := v_item.saved_at;
          v_new_removed_at := COALESCE(v_saved_at, v_observed_at);
          v_new_observed_at := GREATEST(v_item.observed_at, v_observed_at);
          v_new_position := v_item.source_position;
          v_new_provenance := 'stream';
          v_has_removal := true;
        ELSIF v_op = 'add' THEN
          IF v_saved_at IS NOT NULL AND v_item.saved_at IS NULL THEN
            v_new_state := 'present';
            v_new_saved_at := v_saved_at;
            v_new_removed_at := NULL;
            v_new_observed_at := GREATEST(v_item.observed_at, v_observed_at);
            v_new_position := COALESCE(v_position, v_item.source_position);
            v_new_provenance := CASE WHEN v_is_reconcile THEN 'reconcile' ELSE 'stream' END;
          ELSE
            v_stale_count := v_stale_count + 1;
            v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
              'sequence', v_seq, 'tweetId', v_tweet_id,
              'status', 'stale_ignored', 'reason', 'already_present', 'itemRevision', v_item.revision
            ));
            CONTINUE;
          END IF;
        ELSE
          -- observe or reconcile on already-present item: only apply if new date or position fills in.
          IF (v_saved_at IS NOT NULL AND v_item.saved_at IS NULL)
             OR (v_position IS NOT NULL AND v_position IS DISTINCT FROM v_item.source_position) THEN
            IF v_is_reconcile AND v_observed_at <= v_item.observed_at THEN
              v_stale_count := v_stale_count + 1;
              v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
                'sequence', v_seq, 'tweetId', v_tweet_id,
                'status', 'stale_ignored', 'reason', 'stale_reconcile', 'itemRevision', v_item.revision
              ));
              CONTINUE;
            END IF;
            v_new_state := 'present';
            v_new_saved_at := COALESCE(v_item.saved_at, v_saved_at);
            v_new_removed_at := NULL;
            v_new_observed_at := GREATEST(v_item.observed_at, v_observed_at);
            v_new_position := COALESCE(v_position, v_item.source_position);
            v_new_provenance := CASE WHEN v_is_reconcile THEN 'reconcile' ELSE v_item.provenance END;
          ELSE
            v_stale_count := v_stale_count + 1;
            v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
              'sequence', v_seq, 'tweetId', v_tweet_id,
              'status', 'stale_ignored',
              'reason', CASE WHEN v_is_reconcile AND v_observed_at <= v_item.observed_at THEN 'stale_reconcile' ELSE 'duplicate_observation' END,
              'itemRevision', v_item.revision
            ));
            CONTINUE;
          END IF;
        END IF;
      END IF;

      UPDATE private.saved_items AS i
      SET
        state = v_new_state,
        provenance = v_new_provenance,
        saved_at = v_new_saved_at,
        observed_at = v_new_observed_at,
        removed_at = v_new_removed_at,
        source_position = v_new_position,
        generation = v_source.generation,
        revision = v_batch_revision,
        updated_at = now()
      WHERE i.owner_account_id = p_owner_account_id
        AND i.kind = p_kind
        AND i.tweet_id = v_tweet_id;
    END IF;

    v_applied_count := v_applied_count + 1;
    v_outcomes := v_outcomes || jsonb_build_array(jsonb_build_object(
      'sequence', v_seq, 'tweetId', v_tweet_id,
      'status', 'applied', 'reason', NULL, 'itemRevision', v_batch_revision
    ));
    v_applied_events := v_applied_events || jsonb_build_array(jsonb_build_object(
      'sequence', v_seq,
      'operation', v_op,
      'tweetId', v_tweet_id,
      'state', v_new_state,
      'savedAt', v_new_saved_at,
      'observedAt', v_new_observed_at,
      'removedAt', v_new_removed_at,
      'position', v_new_position,
      'reconcile', v_is_reconcile,
      'revision', v_batch_revision
    ));
  END LOOP;

  -- Advance accepted sequence and durable 60s rate-limit counters.
  UPDATE private.saved_devices AS d
  SET
    last_accepted_sequence = v_last_seq,
    sync_window_started_at = v_win_start,
    sync_window_batches = v_win_batches + 1,
    sync_window_events = v_win_events + v_batch_len,
    last_seen_at = now()
  WHERE d.owner_account_id = p_owner_account_id
    AND d.installation_id = p_installation_id
    AND d.kind = p_kind;

  IF v_applied_count > 0 THEN
    v_new_write_revision := v_batch_revision;
    IF v_has_removal THEN
      v_new_removal_revision := v_batch_revision;
    END IF;

    INSERT INTO private.saved_outbox (
      owner_account_id, kind, generation, revision, has_removal, payload
    ) VALUES (
      p_owner_account_id,
      p_kind,
      v_source.generation,
      v_batch_revision,
      v_has_removal,
      jsonb_build_object(
        'action', 'sync_batch',
        'installationId', p_installation_id,
        'events', v_applied_events
      )
    );
  END IF;

  UPDATE private.saved_sources AS s
  SET
    write_revision = v_new_write_revision,
    removal_revision = v_new_removal_revision,
    last_synced_at = now(),
    last_observed_at = CASE
      WHEN v_max_observed_at IS NULL THEN s.last_observed_at
      WHEN s.last_observed_at IS NULL THEN v_max_observed_at
      ELSE GREATEST(s.last_observed_at, v_max_observed_at)
    END,
    backfill_status = COALESCE(p_backfill_status, s.backfill_status),
    updated_at = now()
  WHERE s.owner_account_id = p_owner_account_id
    AND s.kind = p_kind
  RETURNING s.* INTO v_source;

  RETURN jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'generation', v_source.generation,
    'kind', p_kind,
    'nextSequence', v_last_seq + 1,
    'writeRevision', v_new_write_revision,
    'removalRevision', v_new_removal_revision,
    'backfillStatus', v_source.backfill_status,
    'appliedCount', v_applied_count,
    'staleCount', v_stale_count,
    'rejectedCount', v_rejected_count,
    'outcomes', v_outcomes
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.saved_delete_data(
  p_owner_user_id uuid,
  p_owner_account_id text,
  p_scope text
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_kinds text[];
  v_kind text;
  v_source private.saved_sources;
  v_new_gen bigint;
  v_deleted_count integer;
  v_revoked_count integer;
  v_outbox_id bigint;
  v_results jsonb := '[]'::jsonb;
BEGIN
  IF p_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid owner user id' USING ERRCODE = '22023';
  END IF;
  IF p_owner_account_id IS NULL OR p_owner_account_id !~ '^[0-9]{1,20}$' THEN
    RAISE EXCEPTION 'Invalid owner account id' USING ERRCODE = '22023';
  END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('like', 'bookmark', 'all') THEN
    RAISE EXCEPTION 'Invalid delete scope' USING ERRCODE = '22023';
  END IF;

  v_kinds := CASE p_scope
    WHEN 'all' THEN ARRAY['like', 'bookmark']
    ELSE ARRAY[p_scope]
  END;

  -- Verify ownership and lock rows for all target kinds before mutating any state.
  FOREACH v_kind IN ARRAY v_kinds LOOP
    v_source := NULL;
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = v_kind
    FOR UPDATE;

    IF v_source.owner_account_id IS NOT NULL
       AND v_source.owner_user_id IS DISTINCT FROM p_owner_user_id THEN
      RAISE EXCEPTION 'owner_mismatch' USING ERRCODE = '42501';
    END IF;
  END LOOP;

  FOREACH v_kind IN ARRAY v_kinds LOOP
    v_source := NULL;
    SELECT s.* INTO v_source
    FROM private.saved_sources AS s
    WHERE s.owner_account_id = p_owner_account_id
      AND s.kind = v_kind
    FOR UPDATE;

    DELETE FROM private.saved_items AS i
    WHERE i.owner_account_id = p_owner_account_id
      AND i.kind = v_kind;
    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    UPDATE private.saved_devices AS d
    SET
      status = 'revoked',
      revoked_at = now()
    WHERE d.owner_account_id = p_owner_account_id
      AND d.kind = v_kind
      AND d.status = 'active';
    GET DIAGNOSTICS v_revoked_count = ROW_COUNT;

    IF v_source.owner_account_id IS NOT NULL THEN
      v_new_gen := v_source.generation + 1;
      UPDATE private.saved_sources AS s
      SET
        enabled = false,
        paused = false,
        generation = v_new_gen,
        write_revision = 0,
        removal_revision = 0,
        last_synced_at = NULL,
        last_observed_at = NULL,
        backfill_status = 'idle',
        updated_at = now()
      WHERE s.owner_account_id = p_owner_account_id
        AND s.kind = v_kind;
    ELSE
      v_new_gen := 1;
      INSERT INTO private.saved_sources (
        owner_account_id, kind, owner_user_id, enabled, paused,
        generation, write_revision, removal_revision,
        last_synced_at, last_observed_at, backfill_status, updated_at
      ) VALUES (
        p_owner_account_id, v_kind, p_owner_user_id, false, false,
        v_new_gen, 0, 0, NULL, NULL, 'idle', now()
      );
    END IF;

    -- Purge all prior outbox history for this owner/kind so deleted tweet IDs
    -- and installation metadata do not linger after deletion.
    DELETE FROM private.saved_outbox AS o
    WHERE o.owner_account_id = p_owner_account_id
      AND o.kind = v_kind;

    -- Insert a single minimal content-free invalidation row (zero tweet or installation IDs).
    INSERT INTO private.saved_outbox (
      owner_account_id, kind, generation, revision, has_removal, payload
    ) VALUES (
      p_owner_account_id,
      v_kind,
      v_new_gen,
      0,
      true,
      jsonb_build_object(
        'action', 'delete_data',
        'scope', p_scope,
        'generation', v_new_gen
      )
    )
    RETURNING id INTO v_outbox_id;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'kind', v_kind,
      'generation', v_new_gen,
      'writeRevision', 0,
      'removalRevision', 0,
      'deletedItems', v_deleted_count,
      'revokedDevices', v_revoked_count,
      'outboxId', v_outbox_id
    ));
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'scope', p_scope,
    'kinds', v_results
  );
END;
$$;

ALTER FUNCTION private.cleanup_saved_for_deleted_user() OWNER TO postgres;
ALTER FUNCTION public.saved_get_status(text, text, text) OWNER TO postgres;
ALTER FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) OWNER TO postgres;
ALTER FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) OWNER TO postgres;
ALTER FUNCTION public.saved_delete_data(uuid, text, text) OWNER TO postgres;

REVOKE ALL ON FUNCTION private.cleanup_saved_for_deleted_user() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.saved_get_status(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.saved_delete_data(uuid, text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.saved_get_status(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.saved_delete_data(uuid, text, text) TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'readclient') THEN
    REVOKE ALL ON FUNCTION private.cleanup_saved_for_deleted_user() FROM readclient;
    REVOKE ALL ON FUNCTION public.saved_get_status(text, text, text) FROM readclient;
    REVOKE ALL ON FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) FROM readclient;
    REVOKE ALL ON FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) FROM readclient;
    REVOKE ALL ON FUNCTION public.saved_delete_data(uuid, text, text) FROM readclient;
  END IF;
END;
$$;

COMMENT ON FUNCTION private.cleanup_saved_for_deleted_user() IS 'BEFORE DELETE trigger on auth.users that removes all private.saved_outbox, saved_items, saved_devices, and saved_sources rows owned by the deleted user.';
COMMENT ON FUNCTION public.saved_get_status(text, text, text) IS 'Returns per-kind private Saved source status and purgeStatus. Exposes current generation, checkpoints, and purge state only to website sessions (p_installation_id IS NULL) or active installations at the current generation with a matching binding_sha256. service_role only.';
COMMENT ON FUNCTION public.saved_manage_connection(uuid, text, text, text, text, text) IS 'Manages connect, pause, resume, and disconnect for private Saved sources and installation bindings. Disconnect revokes active devices without bumping generation so retained data stays readable on reconnect. service_role only.';
COMMENT ON FUNCTION public.saved_apply_sync_batch(text, text, bigint, text, text, jsonb, text) IS 'Applies an ordered, idempotent private Saved sync batch with installation/binding/generation/consent validation, durable 60s window throttling, per-item baseRevision conflict checks, removal precedence with timestamp+revision-checked reconcile, optional backfill_status updates, and atomic outbox insert. service_role only.';
COMMENT ON FUNCTION public.saved_delete_data(uuid, text, text) IS 'Atomically deletes private Saved items and prior outbox history for a scope (like, bookmark, all), revokes active installations, bumps generation, resets revisions, and enqueues a minimal content-free invalidation row. service_role only.';

DROP TRIGGER IF EXISTS cleanup_saved_for_deleted_user ON auth.users;
CREATE TRIGGER cleanup_saved_for_deleted_user
BEFORE DELETE ON auth.users FOR EACH ROW
EXECUTE FUNCTION private.cleanup_saved_for_deleted_user();

-- Lock down private tables and sequence; only postgres (via SECURITY DEFINER RPCs) accesses them.
ALTER TABLE private.saved_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.saved_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.saved_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.saved_outbox ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  private.saved_sources,
  private.saved_devices,
  private.saved_items,
  private.saved_outbox
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE private.saved_outbox_id_seq
  FROM PUBLIC, anon, authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'readclient') THEN
    REVOKE ALL ON TABLE
      private.saved_sources,
      private.saved_devices,
      private.saved_items,
      private.saved_outbox
      FROM readclient;
    REVOKE ALL ON SEQUENCE private.saved_outbox_id_seq FROM readclient;
  END IF;
END;
$$;
