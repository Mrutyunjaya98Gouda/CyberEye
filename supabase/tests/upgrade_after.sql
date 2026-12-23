DO $$ BEGIN
  ASSERT (SELECT array_agg(status ORDER BY id) = '{completed,failed}' FROM public.scans), 'finished scans stay, unfinished ones fail';
  ASSERT (SELECT array_agg(name) = '{www.done.example}' FROM public.subdomains), 'results stay';
  ASSERT (SELECT count(*) = 1 FROM public.usage_events), 'usage stays';
END $$;
DELETE FROM public.scans; DELETE FROM public.usage_events;
