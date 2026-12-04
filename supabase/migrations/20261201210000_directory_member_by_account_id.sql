-- One directory member by stable account ID, without evaluating the whole
-- public.user_directory view.
--
-- A keyed read of the view (WHERE account_id = $1) still rebuilds its complete
-- opted-in branch, about 31,000 buffers and 1 to 9 seconds per profile request.
-- This function applies the same membership rules to one account only, so every
-- step is an index probe. It returns the view's columns and at most one row.
--
-- It is SECURITY DEFINER on purpose. The view is SECURITY INVOKER, and RLS on
-- public.optin shows the anon role only rows with opted_in = true, so under the
-- website's anon key the view cannot see an explicit opt-out row at all. Here
-- the opt-out checks always see every public.optin row, whichever role calls.
-- Because the definer bypasses RLS, the one public-visibility rule the view
-- inherits from RLS is written out: a tombstoned all_account row is treated as
-- absent ("Data is publicly visible": is_tombstone IS NOT TRUE). The result is
-- therefore the view as anon sees it, minus anything an explicit opt-out
-- excludes. It exposes only fields the directory already publishes.
--
-- Reads stay live: membership and opt-out decisions are never cached.
CREATE OR REPLACE FUNCTION public.directory_member_by_account_id(
  p_account_id text
)
RETURNS TABLE (
  account_id text,
  username text,
  account_display_name text,
  created_at timestamptz,
  num_tweets integer,
  num_followers integer,
  num_following integer,
  num_likes integer,
  bio text,
  website text,
  location text,
  avatar_media_url text,
  archive_at timestamptz,
  archive_uploaded_at timestamptz,
  directory_id text,
  has_archive boolean,
  is_opted_in boolean,
  opted_in_at timestamptz,
  joined_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH acct AS MATERIALIZED (
    SELECT a.*
    FROM public.all_account a
    WHERE a.account_id = p_account_id
      AND a.is_tombstone IS NOT TRUE
  ),
  archived AS MATERIALIZED (
    SELECT
      a.account_id,
      a.username,
      a.account_display_name,
      a.created_at,
      a.num_tweets,
      a.num_followers,
      a.num_following,
      a.num_likes,
      p.bio,
      p.website,
      p.location,
      p.avatar_media_url,
      au.archive_at,
      au.created_at AS archive_uploaded_at,
      'archive:' || a.account_id AS directory_id,
      true AS has_archive,
      oi.is_opted_in IS TRUE AS is_opted_in,
      oi.opted_in_at,
      LEAST(
        au.first_archive_uploaded_at,
        COALESCE(oi.opted_in_at, oi.created_at, au.first_archive_uploaded_at)
      ) AS joined_at
    FROM acct a
    JOIN LATERAL (
      SELECT
        candidate.archive_at,
        candidate.created_at,
        min(candidate.created_at) OVER () AS first_archive_uploaded_at
      FROM public.archive_upload candidate
      WHERE candidate.account_id = a.account_id
        AND candidate.upload_phase = 'completed'
      ORDER BY candidate.id DESC
      LIMIT 1
    ) au ON true
    -- all_profile has one row per account (primary key), as public.profile does
    -- for an account with an upload.
    LEFT JOIN public.all_profile p ON p.account_id = a.account_id
    LEFT JOIN LATERAL (
      SELECT
        bool_or(true) AS is_opted_in,
        min(COALESCE(o.opted_in_at, o.created_at, o.updated_at)) AS opted_in_at,
        min(o.created_at) AS created_at
      FROM public.optin o
      WHERE o.opted_in = true
        AND (
          o.twitter_user_id = a.account_id
          OR lower(o.username) = lower(a.username)
        )
    ) oi ON true
    WHERE NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND blocked.twitter_user_id = a.account_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND lower(blocked.username) = lower(a.username)
      )
  ),
  opted_in AS (
    SELECT
      COALESCE(a.account_id, o.twitter_user_id) AS account_id,
      o.username,
      COALESCE(NULLIF(a.account_display_name, ''), o.username)
        AS account_display_name,
      a.created_at,
      a.num_tweets,
      a.num_followers,
      a.num_following,
      a.num_likes,
      p.bio,
      p.website,
      p.location,
      p.avatar_media_url,
      NULL::timestamptz AS archive_at,
      NULL::timestamptz AS archive_uploaded_at,
      'optin:' || o.id::text AS directory_id,
      false AS has_archive,
      true AS is_opted_in,
      o.opted_in_at,
      COALESCE(o.opted_in_at, o.created_at, o.updated_at) AS joined_at
    FROM public.optin o
    LEFT JOIN acct a ON true
    LEFT JOIN public.all_profile p ON p.account_id = a.account_id
    WHERE o.twitter_user_id = p_account_id
      AND o.opted_in = true
      AND o.explicit_optout IS NOT TRUE
      AND NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND blocked.twitter_user_id = o.twitter_user_id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.optin blocked
        WHERE blocked.explicit_optout IS TRUE
          AND lower(blocked.username) = lower(o.username)
      )
      -- The archive entry wins: by this account ID ...
      AND NOT EXISTS (SELECT 1 FROM archived)
      -- ... or by an archived member that holds the opt-in handle.
      AND NOT EXISTS (
        SELECT 1
        FROM public.all_account m
        WHERE lower(m.username) = lower(o.username)
          AND m.is_tombstone IS NOT TRUE
          AND EXISTS (
            SELECT 1 FROM public.archive_upload u
            WHERE u.account_id = m.account_id
              AND u.upload_phase = 'completed'
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.optin blocked
            WHERE blocked.explicit_optout IS TRUE
              AND blocked.twitter_user_id = m.account_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.optin blocked
            WHERE blocked.explicit_optout IS TRUE
              AND lower(blocked.username) = lower(m.username)
          )
      )
    -- Same pick as the view's DISTINCT ON for one account.
    ORDER BY joined_at ASC NULLS LAST, directory_id
    LIMIT 1
  )
  SELECT * FROM archived
  UNION ALL
  SELECT * FROM opted_in;
$$;

ALTER FUNCTION public.directory_member_by_account_id(text) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.directory_member_by_account_id(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.directory_member_by_account_id(text)
  TO anon, authenticated, service_role;
