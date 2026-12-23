-- Data of version 2.1, written before the newest migrations.
INSERT INTO public.scans (id, user_id, target_domain, status) VALUES
  ('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'done.example', 'completed'),
  ('22222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'running.example', 'running');
INSERT INTO public.subdomains (scan_id, name) VALUES ('11111111-1111-1111-1111-111111111111', 'www.done.example');
INSERT INTO public.usage_events (user_id, kind) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'scan');
