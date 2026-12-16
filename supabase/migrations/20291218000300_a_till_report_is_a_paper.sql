-- r113 invoices-r113-7 (DD-r112-46): the till's Z or PLU report is a paper.
--
-- A photographed end-of-day item-sales report is read like any paper and filed
-- as doc_type 'sales_report'. It is not a purchase: its lines live in
-- `extracted.salesReport`, never in procurement_document_lines, and an owner or
-- a manager confirming it calls the day import (POST
-- /pos-hub/import/:restaurantId/day-report/:documentId), which keeps every
-- guard of the CSV day import.
--
-- The CHECK is dropped and re-added WIDER, as 20260903160000 (line 564) did:
-- every literal that wrote before still writes. The list mirrors DOC_TYPES in
-- apps/api-gateway/src/procurement/documents/document-types.ts.
alter table public.procurement_documents
  drop constraint if exists procurement_documents_doc_type_check;
alter table public.procurement_documents
  add constraint procurement_documents_doc_type_check
  check (doc_type::text in (
    'purchase_order','packing_slip','delivery_receipt','invoice','credit_memo',
    'statement','unknown',
    'receiving_advice','price_list','portal_export','delivery_note','informal_note',
    'sales_report'));
