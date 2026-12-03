-- r112 invoices-r112-g5: freight, fuel, delivery and split-case fees are shared
-- over a paper's lines by the bottles each lists, not by line value.
--
-- Every paper that exists before this migration keeps `value`, so correcting
-- an old paper never moves its cost for an unrelated reason (DD-r111-40: no
-- restating closed months). Every paper read in after it is `bottles`.
--
-- Stamped when the row is written, not when it is verified: the landed cost
-- of a delivery can be worked out before or after the status write in the same
-- verify, so a stamp written at verify could cost a paper by value the first
-- time and by bottles on its first correction, which is the very cost move the
-- rule forbids. A default on insert gives each paper one rule for its life.
--
-- `add column ... default 'value'` fills the existing rows without a rewrite;
-- the default then turns to `bottles` for the rows that come after.

alter table public.procurement_documents
  add column if not exists charge_share_rule text not null default 'value';

alter table public.procurement_documents
  drop constraint if exists procurement_documents_charge_share_rule_check;

alter table public.procurement_documents
  add constraint procurement_documents_charge_share_rule_check
  check (charge_share_rule in ('value', 'bottles'));

alter table public.procurement_documents
  alter column charge_share_rule set default 'bottles';

comment on column public.procurement_documents.charge_share_rule is
  'How this paper''s freight, fuel, delivery and split-case fees are shared over its lines: bottles (by the bottles each line lists) or value (by line value, every paper before r112). Other charges and the discount are always shared by value.';
