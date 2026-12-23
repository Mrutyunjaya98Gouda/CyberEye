-- Fails with an error if any access rule is wrong.
\set ON_ERROR_STOP on
CREATE FUNCTION pg_temp.check_that(ok BOOLEAN, what TEXT) RETURNS VOID LANGUAGE plpgsql AS
  $$ BEGIN IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', what; END IF; RAISE NOTICE 'ok: %', what; END $$;
CREATE FUNCTION pg_temp.fails_with(stmt TEXT, expected TEXT, what TEXT) RETURNS VOID LANGUAGE plpgsql AS
$$ BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%' || expected || '%' THEN RAISE NOTICE 'ok: %', what; RETURN; END IF;
    RAISE EXCEPTION 'FAILED: % (got: %)', what, SQLERRM;
  END;
  RAISE EXCEPTION 'FAILED: % (no error)', what;
END $$;

INSERT INTO public.scans (id, user_id, target_domain) VALUES
  ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a.example'),
  ('22222222-2222-2222-2222-222222222222', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'b.example');
INSERT INTO public.subdomains (scan_id, name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'www.a.example'),
  ('22222222-2222-2222-2222-222222222222', 'www.b.example');

-- Anonymous visitors
SET ROLE anon;
SELECT pg_temp.fails_with($$SELECT * FROM public.scans$$, 'permission denied', 'anon cannot read scans');
SELECT pg_temp.fails_with($$SELECT * FROM public.subdomains$$, 'permission denied', 'anon cannot read results');
SELECT pg_temp.fails_with($$DELETE FROM public.scans$$, 'permission denied', 'anon cannot delete scans');
SELECT pg_temp.fails_with($$SELECT * FROM public.domains$$, 'permission denied', 'anon cannot read domains');
SELECT pg_temp.fails_with($$SELECT * FROM public.usage_events$$, 'permission denied', 'anon cannot read usage');
SELECT pg_temp.fails_with($$SELECT public.request_scan('a.example')$$, 'permission denied', 'anon cannot request a scan');
RESET ROLE;

-- User A
SET ROLE authenticated;
SET request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
SELECT pg_temp.check_that((SELECT array_agg(target_domain) = '{a.example}' FROM public.scans), 'A sees only A''s scans');
SELECT pg_temp.check_that((SELECT array_agg(name) = '{www.a.example}' FROM public.subdomains), 'A sees only A''s subdomains');
SELECT pg_temp.fails_with($$UPDATE public.scans SET total_subdomains = 99$$, 'permission denied', 'A cannot write scan results');
WITH d AS (DELETE FROM public.scans WHERE target_domain = 'b.example' RETURNING 1) SELECT pg_temp.check_that((SELECT count(*) = 0 FROM d), 'A cannot delete B''s scan');
SELECT pg_temp.fails_with($$INSERT INTO public.subdomains (scan_id, name) VALUES ('11111111-1111-1111-1111-111111111111', 'fake.a.example')$$, 'permission denied', 'A cannot invent a finding');
SELECT pg_temp.fails_with($$INSERT INTO public.scans (user_id, target_domain) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a.example')$$, 'permission denied', 'A cannot create a scan without request_scan');
SELECT pg_temp.fails_with($$SELECT public.request_scan('a.example')$$, 'domain_not_verified', 'a domain that was never added cannot be scanned');
SELECT pg_temp.fails_with($$INSERT INTO public.domains (user_id, name, verified_at) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a.example', now())$$, 'permission denied', 'A cannot invent a verified domain');
SELECT pg_temp.fails_with($$SELECT public.add_domain('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a.example')$$, 'permission denied', 'clients cannot call add_domain');
SELECT pg_temp.fails_with($$SELECT * FROM public.claim_next_scan()$$, 'permission denied', 'clients cannot claim scans');
SELECT pg_temp.fails_with($$SELECT public.complete_scan('11111111-1111-1111-1111-111111111111', NULL, '[]', false, NULL)$$, 'permission denied', 'clients cannot complete scans');
SELECT pg_temp.fails_with($$SELECT public.run_maintenance()$$, 'permission denied', 'clients cannot run maintenance');
SELECT pg_temp.fails_with($$INSERT INTO public.usage_events (user_id, kind) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'scan')$$, 'permission denied', 'clients cannot write usage');
SELECT pg_temp.fails_with($$DELETE FROM public.usage_events$$, 'permission denied', 'clients cannot delete usage');
SELECT pg_temp.check_that(NOT public.cancel_scan('22222222-2222-2222-2222-222222222222'), 'A cannot stop B''s scan');
RESET ROLE;

-- Proof of ownership
DELETE FROM public.scans;
SELECT public.add_domain('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a.example'), public.add_domain('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'c.example'), public.add_domain('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'a.example');
SELECT pg_temp.check_that((SELECT count(DISTINCT token) = 3 AND min(length(token)) = 64 FROM public.domains), 'every user and domain gets a different token');
SELECT pg_temp.check_that((SELECT token FROM public.add_domain('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'a.example')) = (SELECT token FROM public.domains WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' AND name = 'a.example'), 'adding a domain twice keeps its token');
SET ROLE authenticated;
SELECT pg_temp.check_that((SELECT count(*) = 2 FROM public.domains), 'A sees only A''s domains');
SELECT pg_temp.fails_with($$UPDATE public.domains SET verified_at = now()$$, 'permission denied', 'A cannot verify a domain by writing to the table');
SELECT pg_temp.fails_with($$SELECT public.request_scan('a.example')$$, 'domain_not_verified', 'an unverified domain cannot be scanned');
RESET ROLE;
UPDATE public.domains SET verified_at = now() WHERE user_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
SET ROLE authenticated;
SELECT pg_temp.fails_with($$SELECT public.request_scan('a.example')$$, 'domain_not_verified', 'the proof of another user does not count');
RESET ROLE;
UPDATE public.domains SET verified_at = now();
SET ROLE authenticated;
SELECT pg_temp.fails_with($$SELECT public.request_scan('sub.a.example')$$, 'domain_not_verified', 'only the exact domain can be scanned');
SELECT pg_temp.check_that(public.request_scan('a.example', '{"httpProbe": false, "extra": 1}') IS NOT NULL, 'a verified domain can be scanned');
SELECT pg_temp.check_that((SELECT scan_options = '{"ctLogs": true, "dnsBruteforce": true, "httpProbe": false, "techFingerprint": true, "takeoverCheck": true}' FROM public.scans), 'only known options are stored');
SELECT public.request_scan('c.example'), public.request_scan('a.example');
SELECT pg_temp.fails_with($$SELECT public.request_scan('a.example')$$, 'too_many_waiting', 'at most three scans wait or run');
SELECT pg_temp.check_that((SELECT count(*) = 3 FROM public.usage_events), 'A can read A''s usage');
SET request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.usage_events), 'B cannot read A''s usage');
SELECT public.request_scan('a.example');
RESET ROLE;

-- Queue
CREATE TEMP TABLE claimed AS SELECT 0 AS n, * FROM public.claim_next_scan() LIMIT 0;
GRANT ALL ON claimed TO service_role;
SET ROLE service_role;
INSERT INTO claimed SELECT 1, * FROM public.claim_next_scan();
INSERT INTO claimed SELECT 2, * FROM public.claim_next_scan();
INSERT INTO claimed SELECT 3, * FROM public.claim_next_scan();
SELECT pg_temp.check_that((SELECT count(*) = 2 AND count(DISTINCT s.user_id) = 2 FROM claimed c JOIN public.scans s ON s.id = c.scan_id), 'one scan runs for each user');
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.claim_next_scan(60, 2)), 'the limit for all users holds');
SELECT pg_temp.check_that((SELECT public.renew_scan(scan_id, lease_token, 40, 'Half way') FROM claimed WHERE n = 1), 'the worker with the lease can report');
SELECT pg_temp.check_that((SELECT NOT public.renew_scan(scan_id, gen_random_uuid(), 40, 'Half way') FROM claimed WHERE n = 1), 'another worker cannot report');
UPDATE public.scans SET lease_expires_at = now() - INTERVAL '1 second' WHERE id = (SELECT scan_id FROM claimed WHERE n = 1);
INSERT INTO claimed SELECT 4, * FROM public.claim_next_scan();
SELECT pg_temp.check_that((SELECT a.scan_id = b.scan_id AND a.lease_token <> b.lease_token FROM claimed a, claimed b WHERE a.n = 1 AND b.n = 4), 'the scan of a stopped worker is given to another one');
SELECT pg_temp.check_that((SELECT NOT public.complete_scan(scan_id, lease_token, '[{"name": "late.a.example", "status": "active"}]', false, NULL) FROM claimed WHERE n = 1), 'the first worker can no longer save results');
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.subdomains), 'and it has written nothing');
SELECT pg_temp.fails_with($$SELECT public.complete_scan(scan_id, lease_token, '[{"name": "ok.a.example", "status": "active", "risk_score": 5}, {"name": "bad.a.example", "status": "active", "risk_score": 500}]', false, NULL) FROM claimed WHERE n = 4$$, 'risk_score', 'a wrong result is refused');
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.subdomains), 'and none of its rows are kept');
SELECT pg_temp.check_that((SELECT public.complete_scan(scan_id, lease_token, '[{"name": "www.a.example", "status": "active", "risk_score": 5, "is_anomaly": false, "takeover_vulnerable": false}, {"name": "old.a.example", "status": "inactive", "risk_score": 80, "is_anomaly": true, "takeover_vulnerable": true, "cloud_provider": "aws"}]', true, 'A note') FROM claimed WHERE n = 4), 'the new worker saves the results');
SELECT pg_temp.check_that((SELECT (status, total_subdomains, active_subdomains, anomalies, cloud_assets, takeover_vulnerable, is_partial, attempts) = ('completed'::public.scan_status, 2, 1, 1, 1, 1, true, 2) FROM public.scans WHERE id = (SELECT scan_id FROM claimed WHERE n = 4)), 'the totals are right');
SELECT pg_temp.check_that((SELECT NOT public.complete_scan(scan_id, lease_token, '[]', false, NULL) FROM claimed WHERE n = 4), 'a scan completes only once');

-- Three tries, then failure
INSERT INTO claimed SELECT 5, * FROM public.claim_next_scan();
SELECT pg_temp.check_that((SELECT public.fail_scan(scan_id, lease_token, 'DNS is down.', true) FROM claimed WHERE n = 5), 'a failed try goes back to the queue');
SELECT pg_temp.check_that((SELECT status = 'pending' AND not_before > now() FROM public.scans WHERE id = (SELECT scan_id FROM claimed WHERE n = 5)), 'and waits before the next one');
UPDATE public.scans SET status = 'running', attempts = 3, lease_expires_at = now() - INTERVAL '1 second' WHERE id = (SELECT scan_id FROM claimed WHERE n = 5);
SELECT public.run_maintenance();
SELECT pg_temp.check_that((SELECT status = 'failed' AND error_message LIKE '%three times%' FROM public.scans WHERE id = (SELECT scan_id FROM claimed WHERE n = 5)), 'a scan that stops three workers fails');

-- A domain that lost its proof while the scan was waiting
UPDATE public.domains SET verified_at = NULL WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.claim_next_scan()), 'a waiting scan is not started without proof');
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.scans WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' AND status = 'pending'), 'and it fails');
UPDATE public.domains SET verified_at = now();
RESET ROLE;

-- Stopping
SET ROLE authenticated;
SET request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
SELECT pg_temp.check_that((SELECT public.cancel_scan(scan_id) FROM (SELECT id AS scan_id FROM public.scans WHERE status = 'running') s), 'B can stop B''s scan');
RESET ROLE;
SELECT pg_temp.check_that((SELECT NOT public.renew_scan(scan_id, lease_token, 50, 'x') FROM claimed WHERE n = 2), 'the worker notices that the scan was stopped');
SELECT pg_temp.check_that((SELECT NOT public.complete_scan(scan_id, lease_token, '[]', false, NULL) FROM claimed WHERE n = 2), 'a stopped scan cannot be completed');

-- Limits
DELETE FROM public.scans;
DELETE FROM public.usage_events;
INSERT INTO public.usage_events (user_id, kind, domain) SELECT 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'scan', 'c.example' FROM generate_series(1, 10);
SET ROLE authenticated;
SET request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
SELECT pg_temp.fails_with($$SELECT public.request_scan('a.example')$$, 'quota_exceeded', 'ten scans an hour for each user');
RESET ROLE;
UPDATE public.usage_events SET created_at = now() - INTERVAL '61 minutes';
SET ROLE authenticated;
SELECT pg_temp.check_that(public.request_scan('a.example') IS NOT NULL, 'the limit ends after an hour');
RESET ROLE;

-- Retention
DELETE FROM public.scans;
INSERT INTO public.scans (user_id, target_domain, status, created_at) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'old', 'completed', now() - INTERVAL '8 days'), ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'new', 'completed', now() - INTERVAL '6 days'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'old', 'completed', now() - INTERVAL '91 days'), ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'new', 'completed', now() - INTERVAL '89 days');
SET ROLE authenticated;
INSERT INTO public.user_settings (user_id, retention_days) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 7);
SELECT pg_temp.fails_with($$INSERT INTO public.user_settings (user_id, retention_days) VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 7)$$, 'row-level security', 'A cannot change B''s settings');
SELECT pg_temp.fails_with($$UPDATE public.user_settings SET retention_days = 9999$$, 'retention_days', 'retention cannot be longer than a year');
RESET ROLE;
INSERT INTO public.usage_events (user_id, kind, created_at) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'ancient', now() - INTERVAL '91 days');
SELECT public.run_maintenance();
SELECT pg_temp.check_that((SELECT array_agg(target_domain) = '{new,new}' FROM public.scans), 'old scans are removed after each user''s own time');
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.usage_events WHERE kind = 'ancient'), 'old usage is removed');
SELECT pg_temp.check_that((public.health_report() ->> 'maintenance_age_seconds')::int < 5, 'the health report knows when maintenance ran');

-- Account deletion
DELETE FROM public.usage_events;
INSERT INTO public.usage_events (user_id, kind, domain) SELECT 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'scan', 'a.example' FROM generate_series(1, 10);
DELETE FROM auth.users WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.scans WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') AND (SELECT count(*) = 0 FROM public.domains WHERE user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') AND (SELECT count(*) = 0 FROM public.user_settings), 'deleting an account removes its data');
SET ROLE authenticated;
SET request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
SELECT pg_temp.fails_with($$SELECT public.request_scan('a.example')$$, 'quota_exceeded', 'a new account does not reset the limit of a domain');
RESET ROLE;
