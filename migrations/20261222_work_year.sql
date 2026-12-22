-- GAWEDEUI: work year independent of deadlines. Run once before publishing frontend.
-- Legacy year: task deadline year; otherwise creation date in WIB. Notes and documents
-- use creation date. Undated legacy records use 2026 (the introduction year).
-- No deletions; projects remain shared across all years; archive/status remain unchanged.
BEGIN;

ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS work_year integer CHECK (work_year BETWEEN 1900 AND 9999);
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS work_year integer CHECK (work_year BETWEEN 1900 AND 9999);
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS work_year integer CHECK (work_year BETWEEN 1900 AND 9999);

UPDATE public.tasks t SET work_year = COALESCE(
    EXTRACT(YEAR FROM t.deadline)::integer,
    EXTRACT(YEAR FROM (NULLIF(to_jsonb(t)->>'created_at','')::timestamptz AT TIME ZONE 'Asia/Jakarta'))::integer,
    2026
) WHERE work_year IS NULL;

UPDATE public.documents d SET work_year = COALESCE(
    EXTRACT(YEAR FROM (NULLIF(to_jsonb(d)->>'created_at','')::timestamptz AT TIME ZONE 'Asia/Jakarta'))::integer, 2026
) WHERE work_year IS NULL;

UPDATE public.notes n SET work_year = COALESCE(
    EXTRACT(YEAR FROM (NULLIF(to_jsonb(n)->>'created_at','')::timestamptz AT TIME ZONE 'Asia/Jakarta'))::integer, 2026
) WHERE work_year IS NULL;

ALTER TABLE public.tasks ALTER COLUMN work_year SET DEFAULT (EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Jakarta'))::integer), ALTER COLUMN work_year SET NOT NULL;
ALTER TABLE public.documents ALTER COLUMN work_year SET DEFAULT (EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Jakarta'))::integer), ALTER COLUMN work_year SET NOT NULL;
ALTER TABLE public.notes ALTER COLUMN work_year SET DEFAULT (EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Jakarta'))::integer), ALTER COLUMN work_year SET NOT NULL;

CREATE INDEX IF NOT EXISTS tasks_work_year_idx ON public.tasks(work_year, archived, project_id);
CREATE INDEX IF NOT EXISTS documents_work_year_idx ON public.documents(work_year, project_id);
CREATE INDEX IF NOT EXISTS notes_work_year_idx ON public.notes(work_year, project_id);

COMMIT;

-- Review results; adjust work_year manually in the application if legacy inference differs.
SELECT 'tasks' AS table_name, work_year, count(*) FROM public.tasks GROUP BY work_year
UNION ALL SELECT 'documents', work_year, count(*) FROM public.documents GROUP BY work_year
UNION ALL SELECT 'notes', work_year, count(*) FROM public.notes GROUP BY work_year
ORDER BY 1,2;
