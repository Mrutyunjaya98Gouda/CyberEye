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
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.scans), 'anon sees no scans');
SELECT pg_temp.check_that((SELECT count(*) = 0 FROM public.subdomains), 'anon sees no subdomains');
WITH d AS (DELETE FROM public.scans RETURNING 1) SELECT pg_temp.check_that((SELECT count(*) = 0 FROM d), 'anon deletes nothing');
RESET ROLE;

-- User A
SET ROLE authenticated;
SET request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
SELECT pg_temp.check_that((SELECT array_agg(target_domain) = '{a.example}' FROM public.scans), 'A sees only A''s scans');
SELECT pg_temp.check_that((SELECT array_agg(name) = '{www.a.example}' FROM public.subdomains), 'A sees only A''s subdomains');
WITH u AS (UPDATE public.scans SET total_subdomains = 99 RETURNING 1) SELECT pg_temp.check_that((SELECT count(*) = 0 FROM u), 'A cannot write scan results');
WITH d AS (DELETE FROM public.scans WHERE target_domain = 'b.example' RETURNING 1) SELECT pg_temp.check_that((SELECT count(*) = 0 FROM d), 'A cannot delete B''s scan');
SELECT pg_temp.fails_with($$INSERT INTO public.subdomains (scan_id, name) VALUES ('11111111-1111-1111-1111-111111111111', 'fake.a.example')$$, 'row-level security', 'A cannot invent a finding');
SELECT pg_temp.fails_with($$INSERT INTO public.scans (user_id, target_domain) VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'x.example')$$, 'row-level security', 'A cannot create a scan for B');
SELECT pg_temp.fails_with($$INSERT INTO public.scans (user_id, target_domain, status) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'x.example', 'completed')$$, 'row-level security', 'A cannot create a completed scan');
SELECT pg_temp.fails_with($$INSERT INTO public.scans (user_id, target_domain, takeover_vulnerable) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'x.example', 9)$$, 'permission denied', 'A cannot fill in results on a new scan');
SELECT pg_temp.fails_with($$INSERT INTO public.scans (user_id, target_domain) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', repeat('x', 254))$$, 'row-level security', 'an oversized domain is refused');
WITH i AS (INSERT INTO public.scans (user_id, target_domain, status, scan_options) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'new.example', 'pending', '{"ctLogs": true}') RETURNING 1) SELECT pg_temp.check_that((SELECT count(*) = 1 FROM i), 'A can create a pending scan');
DELETE FROM public.scans WHERE target_domain = 'new.example';
SELECT pg_temp.fails_with($$SELECT public.claim_scan('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$, 'permission denied', 'clients cannot call claim_scan');
SELECT pg_temp.fails_with($$SELECT count(*) FROM public.usage_events$$, 'permission denied', 'clients cannot read usage');
SELECT pg_temp.check_that(NOT public.cancel_scan('22222222-2222-2222-2222-222222222222'), 'A cannot stop B''s scan');
RESET ROLE;

-- Edge function (service role)
SET ROLE service_role;
SELECT pg_temp.fails_with($$SELECT public.claim_scan('22222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$, 'scan_not_found', 'claiming another user''s scan is refused');
SELECT pg_temp.check_that(public.claim_scan('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') = 'a.example', 'the owner''s scan is claimed');
SELECT pg_temp.fails_with($$SELECT public.claim_scan('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$, 'scan_not_pending', 'a scan cannot be claimed twice');
INSERT INTO public.scans (id, user_id, target_domain) VALUES ('33333333-3333-3333-3333-333333333333', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'c.example');
SELECT pg_temp.fails_with($$SELECT public.claim_scan('33333333-3333-3333-3333-333333333333', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')$$, 'scan_already_running', 'only one scan runs per user');
UPDATE public.scans SET started_at = now() - INTERVAL '11 minutes' WHERE id = '11111111-1111-1111-1111-111111111111';
SELECT pg_temp.fails_with($$SELECT public.claim_scan('33333333-3333-3333-3333-333333333333', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 1)$$, 'quota_exceeded', 'the hourly quota is enforced');
DELETE FROM public.scans WHERE id = '11111111-1111-1111-1111-111111111111';
SELECT pg_temp.fails_with($$SELECT public.claim_scan('33333333-3333-3333-3333-333333333333', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 1)$$, 'quota_exceeded', 'deleting a scan does not reset the quota');
SELECT pg_temp.check_that(public.claim_scan('33333333-3333-3333-3333-333333333333', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 2) = 'c.example', 'a scan within quota is claimed');
RESET ROLE;

SET ROLE authenticated;
SELECT pg_temp.check_that(public.cancel_scan('33333333-3333-3333-3333-333333333333'), 'A can stop A''s scan');
SELECT pg_temp.check_that((SELECT status = 'failed' FROM public.scans WHERE id = '33333333-3333-3333-3333-333333333333'), 'a stopped scan is not running');
RESET ROLE;
