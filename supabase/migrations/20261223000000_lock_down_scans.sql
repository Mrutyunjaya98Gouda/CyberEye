-- Closes a data exposure and moves scan state changes into the database.
--
-- 1. The two "service role" policies named no role, so PostgreSQL applied them
--    to PUBLIC: anyone could read, change or delete every user's scans. The
--    service role bypasses row level security, so nothing needs them.
-- 2. Clients can no longer write results. Only the edge function can.
-- 3. claim_scan() checks ownership and quota in one transaction.

DROP POLICY IF EXISTS "Service role can manage all subdomains" ON public.subdomains;
DROP POLICY IF EXISTS "Service role can manage all scans" ON public.scans;

-- Results come from the edge function, so clients do not need to write them.
DROP POLICY IF EXISTS "Users can create subdomains in their scans" ON public.subdomains;
DROP POLICY IF EXISTS "Users can delete subdomains from their scans" ON public.subdomains;
DROP POLICY IF EXISTS "Users can update their own scans" ON public.scans;

DROP POLICY IF EXISTS "Users can create their own scans" ON public.scans;
CREATE POLICY "Users can create their own pending scans"
ON public.scans FOR INSERT TO authenticated
WITH CHECK (
  auth.uid() = user_id
  AND status = 'pending'
  AND started_at IS NULL
  AND completed_at IS NULL
  AND char_length(target_domain) <= 253
);
-- The policy cannot stop a client from filling in result columns, so do that here.
REVOKE INSERT ON public.scans FROM PUBLIC, anon, authenticated;
GRANT INSERT (user_id, target_domain, status, scan_options) ON public.scans TO authenticated;

ALTER TABLE public.scans
  ADD COLUMN IF NOT EXISTS progress INTEGER NOT NULL DEFAULT 0
    CHECK (progress BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS stage TEXT,
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS is_partial BOOLEAN NOT NULL DEFAULT FALSE;

-- Usage is kept apart from scans so that deleting a scan does not reset a quota.
CREATE TABLE IF NOT EXISTS public.usage_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_usage_events_lookup
  ON public.usage_events (user_id, kind, created_at DESC);
ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.usage_events FROM PUBLIC, anon, authenticated;
-- No policies on purpose: only the service role and the functions below use it.

CREATE OR REPLACE FUNCTION public.consume_quota(
  p_user_id UUID, p_kind TEXT, p_limit INTEGER, p_window INTERVAL
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  used INTEGER;
BEGIN
  -- Serialise per user and kind so parallel requests cannot both pass.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':' || p_kind, 0)
  );
  SELECT count(*) INTO used FROM public.usage_events
   WHERE user_id = p_user_id AND kind = p_kind
     AND created_at > pg_catalog.now() - p_window;
  IF used >= p_limit THEN
    RETURN FALSE;
  END IF;
  INSERT INTO public.usage_events (user_id, kind) VALUES (p_user_id, p_kind);
  RETURN TRUE;
END;
$$;

-- Returns the domain to scan, or raises an error whose message is one of:
-- scan_not_found, scan_not_pending, scan_already_running, quota_exceeded.
CREATE OR REPLACE FUNCTION public.claim_scan(
  p_scan_id UUID, p_user_id UUID, p_hourly_limit INTEGER DEFAULT 10
) RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  scan public.scans%ROWTYPE;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':claim', 0)
  );

  -- A worker that died leaves its scan running. Release it after ten minutes.
  UPDATE public.scans
     SET status = 'failed', completed_at = pg_catalog.now(),
         error_message = 'The scan stopped responding.'
   WHERE user_id = p_user_id AND status = 'running'
     AND started_at < pg_catalog.now() - INTERVAL '10 minutes';

  SELECT * INTO scan FROM public.scans
   WHERE id = p_scan_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'scan_not_found'; END IF;
  IF scan.status <> 'pending' THEN RAISE EXCEPTION 'scan_not_pending'; END IF;
  IF EXISTS (
    SELECT 1 FROM public.scans WHERE user_id = p_user_id AND status = 'running'
  ) THEN
    RAISE EXCEPTION 'scan_already_running';
  END IF;
  IF NOT public.consume_quota(p_user_id, 'scan', p_hourly_limit, INTERVAL '1 hour') THEN
    RAISE EXCEPTION 'quota_exceeded';
  END IF;

  UPDATE public.scans
     SET status = 'running', started_at = pg_catalog.now(), progress = 0,
         stage = 'Starting', error_message = NULL
   WHERE id = p_scan_id;
  RETURN scan.target_domain;
END;
$$;

-- Lets the signed-in owner stop a scan. The worker notices and stops.
CREATE OR REPLACE FUNCTION public.cancel_scan(p_scan_id UUID) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.scans
     SET status = 'failed', completed_at = pg_catalog.now(),
         error_message = 'Stopped by you.'
   WHERE id = p_scan_id AND user_id = auth.uid()
     AND status IN ('pending', 'running');
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_quota(UUID, TEXT, INTEGER, INTERVAL) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_scan(UUID, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_scan(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consume_quota(UUID, TEXT, INTEGER, INTERVAL) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_scan(UUID, UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_scan(UUID) TO authenticated;
