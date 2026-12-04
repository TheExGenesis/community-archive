-- The archive processor's re-ingestion guard: every tweet ID one account has
-- asked to delete, in one keyed read.
--
-- public.policy_deleted_tweet_ids(text[]) answers "who asked to delete these
-- tweet IDs" and leaves the author comparison to the writer. That is the right
-- contract for a writer that sees tweets by many authors, but an archive
-- upload only writes tweets authored by its owner, and holds up to several
-- hundred thousand of them. Sending every ID would mean hundreds of chunked
-- calls inside the owner's policy-lock transaction, while the owner's deletion
-- set is small. This function returns that set by the primary key prefix
-- (account_id, tweet_id) in one call.
--
-- Only the account's own records count: a deletion another account recorded
-- for the same tweet ID never suppresses the owner's tweet (delete_own_tweets
-- accepts IDs PostgreSQL does not hold, so a record does not prove
-- authorship).
--
-- It returns one text[] rather than a row set, so a PostgREST caller cannot be
-- cut short by max-rows; a truncated list would fail open.

CREATE OR REPLACE FUNCTION public.policy_deleted_tweet_ids_for_account(
  p_account_id text
)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_account_id IS NULL
     OR p_account_id !~ '^(0|[1-9][0-9]{0,19})$' THEN
    RAISE EXCEPTION 'a numeric account ID is required'
      USING ERRCODE = '22023';
  END IF;

  RETURN COALESCE((
    SELECT array_agg(deletion.tweet_id ORDER BY deletion.tweet_id)
    FROM private.member_tweet_deletions AS deletion
    WHERE deletion.account_id = p_account_id
  ), ARRAY[]::text[]);
END;
$$;

ALTER FUNCTION public.policy_deleted_tweet_ids_for_account(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.policy_deleted_tweet_ids_for_account(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.policy_deleted_tweet_ids_for_account(text)
  TO service_role;

COMMENT ON FUNCTION public.policy_deleted_tweet_ids_for_account(text) IS 'Every tweet ID the given account asked to delete (private.member_tweet_deletions). Writers of that account''s own tweets drop these before writing; service_role only.';
