-- r113 invoices-r113-8 (DD-r112-47): a paper split out of a bundled PDF names
-- the bundle it came from.
--
-- POST /procurement/documents/:id/split files one paper per page range through
-- the normal intake, stamps each new paper with the bundle's id here, and marks
-- the bundle superseded. The bundle row and its file are kept (TTK 82), so the
-- reference never dangles: `on delete restrict` keeps it that way.
alter table public.procurement_documents
  add column if not exists split_from_document_id uuid
    references public.procurement_documents(id) on delete restrict;

comment on column public.procurement_documents.split_from_document_id is
  'The bundled PDF this paper was split out of (r113 invoices-r113-8). NULL for a paper that arrived on its own.';

create index if not exists idx_procurement_documents_split_from
  on public.procurement_documents (split_from_document_id)
  where split_from_document_id is not null;
