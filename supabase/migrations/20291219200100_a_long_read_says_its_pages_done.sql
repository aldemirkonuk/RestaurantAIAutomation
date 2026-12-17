-- r113 menu-g6: a long background menu read says which pages are done.
--
-- read_progress is {"pagesDone": int, "pagesTotal": int} while a split read
-- goes on, written by the gateway after each sequential page-range chunk
-- (menu-read-progress.ts keeps it from going backwards; a truncate-then-split
-- restart writes the new count). NULL means the count is not known (a photo,
-- or a PDF read in one request): the page then says words only, never a bar.
-- These are the server's page chunks, not upload bytes.

alter table public.restaurant_menus
  add column if not exists read_progress jsonb;

alter table public.restaurant_menus
  drop constraint if exists restaurant_menus_read_progress_shape;

alter table public.restaurant_menus
  add constraint restaurant_menus_read_progress_shape check (
    read_progress is null
    -- CASE fixes the order: a value is cast only once it is known to be whole digits (at most 6).
    or coalesce(
      case
        when jsonb_typeof(read_progress) = 'object'
          and jsonb_typeof(read_progress -> 'pagesDone') = 'number'
          and jsonb_typeof(read_progress -> 'pagesTotal') = 'number'
          and (read_progress ->> 'pagesDone') ~ '^[0-9]{1,6}$'
          and (read_progress ->> 'pagesTotal') ~ '^[0-9]{1,6}$'
        then (read_progress ->> 'pagesTotal')::int >= 1
          and (read_progress ->> 'pagesDone')::int <= (read_progress ->> 'pagesTotal')::int
        else false
      end,
      false
    )
  );

comment on column public.restaurant_menus.read_progress is
  'r113 menu-g6: {pagesDone, pagesTotal} of a split background read while it goes on (whole pages, done <= total); NULL when the page count is not known. Written by the gateway only; said by GET /menu-versions/:id/read.';
