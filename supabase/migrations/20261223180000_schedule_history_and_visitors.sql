-- pg_cron writes a row for every run and never removes one. The maintenance runs every
-- minute, so that would be half a million rows a year.
DO $$
BEGIN
  IF pg_catalog.to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.schedule('cybereye-schedule-history', '23 3 * * *',
      'DELETE FROM cron.job_run_details WHERE start_time < now() - INTERVAL ''7 days''');
  END IF;
END;
$$;

-- Row level security already gives visitors nothing. Without these rights, a mistake in a
-- later policy cannot give them anything either.
REVOKE ALL ON public.scans, public.subdomains FROM anon;
