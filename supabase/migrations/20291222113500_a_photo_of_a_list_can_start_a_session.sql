-- The studio offers photos of a wine list, and the table refused the kind, so
-- every photo upload failed before it was read.
alter table public.onboarding_sessions drop constraint if exists onboarding_sessions_source_type_check;
alter table public.onboarding_sessions
  add constraint onboarding_sessions_source_type_check
  check (source_type = any (array['pdf_upload'::text, 'image_upload'::text, 'url_crawl'::text, 'manual_seed'::text]));
