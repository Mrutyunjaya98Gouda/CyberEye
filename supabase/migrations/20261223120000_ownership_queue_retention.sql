-- 1. Nobody can scan a domain without proving control of it through DNS.
-- 2. Scans are a queue with leases, so a scan survives a stopped worker.
-- 3. Old data is removed, and usage can be read by its owner.

-- ---------------------------------------------------------------- domains

CREATE TABLE public.domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (name = lower(name) AND char_length(name) BETWEEN 3 AND 253),
  -- 244 random bits. It is different for every user, so a record proves who asked for it.
  token TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  verified_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);
ALTER TABLE public.domains ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.domains FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.domains TO authenticated;
CREATE POLICY "Users can view their own domains" ON public.domains
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "Users can remove their own domains" ON public.domains
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Called by the "domains" function, which has already checked the name.
CREATE FUNCTION public.add_domain(p_user_id UUID, p_name TEXT) RETURNS public.domains
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  result public.domains%ROWTYPE;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text || ':domains', 0)
  );
  SELECT * INTO result FROM public.domains WHERE user_id = p_user_id AND name = p_name;
  IF FOUND THEN RETURN result; END IF;
  IF (SELECT count(*) FROM public.domains WHERE user_id = p_user_id) >= 50 THEN
    RAISE EXCEPTION 'too_many_domains';
  END IF;
  INSERT INTO public.domains (user_id, name) VALUES (p_user_id, p_name) RETURNING * INTO result;
  RETURN result;
END;
$$;

-- ---------------------------------------------------------------- settings

CREATE TABLE public.user_settings (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  retention_days INTEGER NOT NULL DEFAULT 90 CHECK (retention_days BETWEEN 1 AND 365)
);
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_settings TO authenticated;
CREATE POLICY "Users manage their own settings" ON public.user_settings
  FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- ---------------------------------------------------------------- usage

-- Deleting an account keeps the domain and the time without the user, so that it
-- cannot be used to reset the limit for a domain. Rows are removed after 90 days.
ALTER TABLE public.usage_events
  ADD COLUMN domain TEXT,
  ALTER COLUMN user_id DROP NOT NULL,
  DROP CONSTRAINT usage_events_user_id_fkey,
  ADD CONSTRAINT usage_events_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE INDEX idx_usage_events_domain ON public.usage_events (domain, created_at DESC);
CREATE INDEX idx_usage_events_created ON public.usage_events (created_at);
GRANT SELECT ON public.usage_events TO authenticated;
CREATE POLICY "Users can view their own usage" ON public.usage_events
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- ---------------------------------------------------------------- queue

DROP FUNCTION public.claim_scan(UUID, UUID, INTEGER);
DROP POLICY "Users can create their own pending scans" ON public.scans;
REVOKE INSERT (user_id, target_domain, status, scan_options) ON public.scans FROM authenticated;
REVOKE INSERT, UPDATE, TRUNCATE ON public.scans, public.subdomains FROM PUBLIC, anon, authenticated;
REVOKE DELETE ON public.subdomains FROM PUBLIC, anon, authenticated;

ALTER TABLE public.scans
  ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN not_before TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A worker may write only while it holds the lease. Each claim gets a new one.
  ADD COLUMN lease_token UUID,
  ADD COLUMN lease_expires_at TIMESTAMPTZ;
ALTER TABLE public.subdomains ADD COLUMN takeover_evidence TEXT;
CREATE INDEX idx_scans_queue ON public.scans (created_at) WHERE status = 'pending';
CREATE INDEX idx_scans_running ON public.scans (lease_expires_at) WHERE status = 'running';

-- Scans from before the queue have no proof of ownership and no worker.
UPDATE public.scans
   SET status = 'failed', completed_at = now(),
       error_message = 'Stopped by an upgrade. Please start it again.'
 WHERE status IN ('pending', 'running');

-- Puts a scan of the signed-in user into the queue. Errors: not_signed_in,
-- domain_not_verified, too_many_waiting, quota_exceeded.
CREATE FUNCTION public.request_scan(p_domain TEXT, p_options JSONB DEFAULT '{}') RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  uid UUID := auth.uid();
  scan_id UUID;
  hour_ago TIMESTAMPTZ := pg_catalog.now() - INTERVAL '1 hour';
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not_signed_in'; END IF;
  -- The user first and then the domain, in every call, so two calls cannot block each other.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text || ':scan', 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('domain:' || p_domain, 0));

  IF NOT EXISTS (
    SELECT 1 FROM public.domains
     WHERE user_id = uid AND name = p_domain AND verified_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'domain_not_verified';
  END IF;
  IF (SELECT count(*) FROM public.scans
       WHERE user_id = uid AND status IN ('pending', 'running')) >= 3 THEN
    RAISE EXCEPTION 'too_many_waiting';
  END IF;
  IF (SELECT count(*) FROM public.usage_events
       WHERE user_id = uid AND kind = 'scan' AND created_at > hour_ago) >= 10
     OR (SELECT count(*) FROM public.usage_events
       WHERE domain = p_domain AND kind = 'scan' AND created_at > hour_ago) >= 10 THEN
    RAISE EXCEPTION 'quota_exceeded';
  END IF;

  INSERT INTO public.usage_events (user_id, kind, domain) VALUES (uid, 'scan', p_domain);
  INSERT INTO public.scans (user_id, target_domain, scan_options, stage)
  VALUES (uid, p_domain, (
    -- Only the known switches are stored. Anything but false means on.
    SELECT pg_catalog.jsonb_object_agg(key, coalesce(p_options -> key, 'true') <> 'false'::jsonb)
      FROM pg_catalog.unnest(
        ARRAY['ctLogs', 'dnsBruteforce', 'httpProbe', 'techFingerprint', 'takeoverCheck']
      ) AS key
  ), 'Waiting for a worker')
  RETURNING id INTO scan_id;
  RETURN scan_id;
END;
$$;

-- Gives scans of stopped workers back to the queue. After three tries they fail.
CREATE FUNCTION public.release_expired_scans() RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  released INTEGER;
BEGIN
  UPDATE public.scans
     SET status = (CASE WHEN attempts >= 3 THEN 'failed' ELSE 'pending' END)::public.scan_status,
         completed_at = CASE WHEN attempts >= 3 THEN pg_catalog.now() END,
         error_message = CASE WHEN attempts >= 3 THEN 'The scan stopped responding three times.' END,
         stage = CASE WHEN attempts >= 3 THEN stage ELSE 'Waiting to start again' END,
         progress = 0, lease_token = NULL, lease_expires_at = NULL
   WHERE status = 'running' AND lease_expires_at < pg_catalog.now();
  GET DIAGNOSTICS released = ROW_COUNT;
  RETURN released;
END;
$$;

-- Gives the oldest waiting scan to a worker, or returns no row.
CREATE FUNCTION public.claim_next_scan(
  p_lease_seconds INTEGER DEFAULT 60, p_max_running INTEGER DEFAULT 5
) RETURNS TABLE (
  scan_id UUID, target_domain TEXT, scan_options JSONB, lease_token UUID,
  domain_id UUID, domain_token TEXT
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE
  next_scan public.scans%ROWTYPE;
  proof public.domains%ROWTYPE;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('claim', 0));
  PERFORM public.release_expired_scans();
  LOOP
    IF (SELECT count(*) FROM public.scans WHERE status = 'running') >= p_max_running THEN
      RETURN;
    END IF;
    -- One running scan for each user, so that nobody can fill all places.
    SELECT * INTO next_scan FROM public.scans AS s
     WHERE s.status = 'pending' AND s.not_before <= pg_catalog.now()
       AND NOT EXISTS (
         SELECT 1 FROM public.scans AS r WHERE r.user_id = s.user_id AND r.status = 'running'
       )
     ORDER BY s.created_at LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN RETURN; END IF;

    SELECT * INTO proof FROM public.domains AS d
     WHERE d.user_id = next_scan.user_id AND d.name = next_scan.target_domain
       AND d.verified_at IS NOT NULL;
    EXIT WHEN FOUND;
    UPDATE public.scans SET status = 'failed', completed_at = pg_catalog.now(),
           error_message = 'This domain is no longer verified.'
     WHERE id = next_scan.id;
  END LOOP;

  RETURN QUERY
  UPDATE public.scans AS s
     SET status = 'running', started_at = pg_catalog.now(), attempts = s.attempts + 1,
         progress = 0, stage = 'Starting', error_message = NULL,
         lease_token = pg_catalog.gen_random_uuid(),
         lease_expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => p_lease_seconds)
   WHERE s.id = next_scan.id
  RETURNING s.id, s.target_domain, s.scan_options, s.lease_token, proof.id, proof.token;
END;
$$;

-- Saves progress and extends the lease. False means that the worker must stop.
CREATE FUNCTION public.renew_scan(
  p_scan_id UUID, p_lease_token UUID, p_progress INTEGER, p_stage TEXT,
  p_lease_seconds INTEGER DEFAULT 60
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.scans
     SET progress = p_progress, stage = p_stage,
         lease_expires_at = pg_catalog.now() + pg_catalog.make_interval(secs => p_lease_seconds)
   WHERE id = p_scan_id AND lease_token = p_lease_token AND status = 'running';
  RETURN FOUND;
END;
$$;

-- Saves all results and finishes the scan in one transaction, or changes nothing.
CREATE FUNCTION public.complete_scan(
  p_scan_id UUID, p_lease_token UUID, p_findings JSONB, p_partial BOOLEAN, p_notes TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.scans
   WHERE id = p_scan_id AND lease_token = p_lease_token AND status = 'running' FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;

  INSERT INTO public.subdomains (
    scan_id, name, status, ip_addresses, http_status, https_status, technologies, server,
    cloud_provider, risk_score, is_anomaly, anomaly_reason, takeover_vulnerable, takeover_type,
    takeover_evidence, cname_record, dns_records, wayback_urls
  )
  SELECT p_scan_id, f.name, f.status, f.ip_addresses, f.http_status, f.https_status,
         f.technologies, f.server, f.cloud_provider, f.risk_score, f.is_anomaly,
         f.anomaly_reason, f.takeover_vulnerable, f.takeover_type, f.takeover_evidence, f.cname_record,
         f.dns_records, f.wayback_urls
    FROM pg_catalog.jsonb_populate_recordset(NULL::public.subdomains, p_findings) AS f;

  UPDATE public.scans AS s
     SET status = 'completed', completed_at = pg_catalog.now(), progress = 100, stage = 'Done',
         is_partial = p_partial, error_message = p_notes, lease_token = NULL,
         lease_expires_at = NULL, total_subdomains = c.total, active_subdomains = c.active,
         anomalies = c.anomalies, cloud_assets = c.cloud, takeover_vulnerable = c.takeover
    FROM (
      SELECT count(*) AS total,
             count(*) FILTER (WHERE status = 'active') AS active,
             count(*) FILTER (WHERE is_anomaly) AS anomalies,
             count(*) FILTER (WHERE cloud_provider IS NOT NULL) AS cloud,
             count(*) FILTER (WHERE takeover_vulnerable) AS takeover
        FROM public.subdomains WHERE scan_id = p_scan_id
    ) AS c
   WHERE s.id = p_scan_id;
  RETURN TRUE;
END;
$$;

-- Ends a try without results. With p_retry the scan goes back to the queue,
-- unless this was its third try.
CREATE FUNCTION public.fail_scan(
  p_scan_id UUID, p_lease_token UUID, p_message TEXT, p_retry BOOLEAN
) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.scans
     SET status = (CASE WHEN p_retry AND attempts < 3 THEN 'pending' ELSE 'failed' END)::public.scan_status,
         completed_at = CASE WHEN p_retry AND attempts < 3 THEN NULL ELSE pg_catalog.now() END,
         not_before = pg_catalog.now() + attempts * INTERVAL '30 seconds',
         stage = 'Waiting to start again', progress = 0, error_message = p_message,
         lease_token = NULL, lease_expires_at = NULL
   WHERE id = p_scan_id AND lease_token = p_lease_token AND status = 'running';
  RETURN FOUND;
END;
$$;

-- ---------------------------------------------------------------- maintenance

CREATE TABLE public.maintenance (
  only_row BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (only_row),
  last_run TIMESTAMPTZ
);
INSERT INTO public.maintenance DEFAULT VALUES;
ALTER TABLE public.maintenance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.maintenance FROM PUBLIC, anon, authenticated;

-- Runs every minute. Releases stopped scans, removes old data and wakes a
-- worker if one is needed and its address is in the vault.
CREATE FUNCTION public.run_maintenance() RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  released INTEGER;
  old_scans INTEGER;
  old_usage INTEGER;
  old_domains INTEGER;
  worker_url TEXT;
  worker_secret TEXT;
BEGIN
  released := public.release_expired_scans();

  DELETE FROM public.scans AS s
   WHERE s.status IN ('completed', 'failed')
     AND s.created_at < pg_catalog.now() - pg_catalog.make_interval(days => coalesce(
       (SELECT retention_days FROM public.user_settings AS u WHERE u.user_id = s.user_id), 90));
  GET DIAGNOSTICS old_scans = ROW_COUNT;
  DELETE FROM public.usage_events WHERE created_at < pg_catalog.now() - INTERVAL '90 days';
  GET DIAGNOSTICS old_usage = ROW_COUNT;
  DELETE FROM public.domains
   WHERE verified_at IS NULL AND created_at < pg_catalog.now() - INTERVAL '30 days';
  GET DIAGNOSTICS old_domains = ROW_COUNT;

  UPDATE public.maintenance SET last_run = pg_catalog.now() WHERE only_row;

  IF pg_catalog.to_regclass('vault.decrypted_secrets') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.scans WHERE status = 'pending' AND not_before <= pg_catalog.now()
     ) THEN
    SELECT decrypted_secret INTO worker_url
      FROM vault.decrypted_secrets WHERE name = 'cybereye_worker_url';
    SELECT decrypted_secret INTO worker_secret
      FROM vault.decrypted_secrets WHERE name = 'cybereye_worker_secret';
    IF worker_url IS NOT NULL AND worker_secret IS NOT NULL THEN
      PERFORM net.http_post(
        url := worker_url, body := '{}'::jsonb,
        headers := pg_catalog.jsonb_build_object(
          'Content-Type', 'application/json', 'x-worker-secret', worker_secret)
      );
    END IF;
  END IF;

  RETURN pg_catalog.jsonb_build_object('released', released, 'scans', old_scans,
    'usage', old_usage, 'domains', old_domains);
END;
$$;

-- Counts only, because the health page is public.
CREATE FUNCTION public.health_report() RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT pg_catalog.jsonb_build_object(
    'waiting', count(*) FILTER (WHERE status = 'pending'),
    'running', count(*) FILTER (WHERE status = 'running'),
    'oldest_waiting_seconds', coalesce(pg_catalog.floor(extract(epoch FROM
      pg_catalog.now() - min(not_before) FILTER (WHERE status = 'pending'))), 0),
    'maintenance_age_seconds', (SELECT pg_catalog.floor(extract(epoch FROM
      pg_catalog.now() - last_run)) FROM public.maintenance)
  ) FROM public.scans WHERE status IN ('pending', 'running');
$$;

-- ---------------------------------------------------------------- permissions

REVOKE ALL ON FUNCTION
  public.add_domain(UUID, TEXT),
  public.request_scan(TEXT, JSONB),
  public.release_expired_scans(),
  public.claim_next_scan(INTEGER, INTEGER),
  public.renew_scan(UUID, UUID, INTEGER, TEXT, INTEGER),
  public.complete_scan(UUID, UUID, JSONB, BOOLEAN, TEXT),
  public.fail_scan(UUID, UUID, TEXT, BOOLEAN),
  public.run_maintenance(),
  public.health_report()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_scan(TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION
  public.add_domain(UUID, TEXT),
  public.claim_next_scan(INTEGER, INTEGER),
  public.renew_scan(UUID, UUID, INTEGER, TEXT, INTEGER),
  public.complete_scan(UUID, UUID, JSONB, BOOLEAN, TEXT),
  public.fail_scan(UUID, UUID, TEXT, BOOLEAN),
  public.run_maintenance(),
  public.health_report()
TO service_role;

-- Supabase has both extensions. Plain PostgreSQL, used in one test, does not.
DO $$
BEGIN
  IF (SELECT count(*) = 2 FROM pg_available_extensions WHERE name IN ('pg_cron', 'pg_net')) THEN
    CREATE EXTENSION IF NOT EXISTS pg_net;
    CREATE EXTENSION IF NOT EXISTS pg_cron;
    PERFORM cron.schedule('cybereye-maintenance', '* * * * *', 'SELECT public.run_maintenance()');
  END IF;
END;
$$;
