-- The Mail ledger history (limit 100) and the receipts list (limit 50) read one house's
-- rows newest first. Each had only restaurant_id indexed, so a house with many rows was
-- read whole and sorted for its first 100 / 50 (EXPLAIN ANALYZE on 40,000 seeded rows,
-- 28,000 in one house: conversations 22.0 ms Seq Scan + top-N sort -> 0.17 ms Index Scan,
-- documents 15.1 ms -> 0.09 ms). Additive, no data change.
CREATE INDEX IF NOT EXISTS procurement_conversations_restaurant_created_idx
  ON public.procurement_conversations (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS procurement_documents_restaurant_created_idx
  ON public.procurement_documents (restaurant_id, created_at DESC);
