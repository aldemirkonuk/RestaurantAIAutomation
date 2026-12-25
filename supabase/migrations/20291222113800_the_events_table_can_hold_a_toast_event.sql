-- The events table can hold a Toast event.
--
-- toast.service.ts writes one events row per webhook before it moves any stock,
-- with source_page 'toast_webhook' and one of the event types below. Both
-- columns are enums and neither held any of these words, so the insert failed
-- with 22P02 for every event of a linked house. The handler answers such a
-- failure 200 with status "error", so Toast would not have sent the sale again
-- and its stock would never have moved. No house was linked before
-- 20291222113700, so no sale was lost this way.
--
-- Adding a value changes no stored row. The new values are not used in this
-- file: a value may not be used in the transaction that adds it.

ALTER TYPE public.source_page ADD VALUE IF NOT EXISTS 'toast_webhook';

ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'pos_order_created';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'pos_order_updated';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'pos_order_closed';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'pos_order_paid';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'pos_order_voided';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'pos_stock_updated';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'pos_stock_out';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'pos_stock_low';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'menu_updated';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'menuItem_updated';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'menuItem_created';
ALTER TYPE public.event_type ADD VALUE IF NOT EXISTS 'menuItem_deleted';
