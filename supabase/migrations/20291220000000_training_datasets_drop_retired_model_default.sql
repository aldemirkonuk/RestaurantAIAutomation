-- The column defaulted to 'gemini-2.0-flash', which Google shut down 2026-06-01,
-- so a writer that omitted the value would have recorded a model that cannot have
-- produced the row. Every writer passes model_version; no default is correct.
ALTER TABLE public.training_datasets ALTER COLUMN model_version DROP DEFAULT;
