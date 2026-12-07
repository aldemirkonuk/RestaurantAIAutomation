-- The Mail ledger history (limit 100) and the receipts list (limit 50) read one house's
-- rows newest first. Each had only restaurant_id indexed (conversations also has
-- idx_procurement_conversations_created, a created_at index with no restaurant_id), so
-- a house's rows were read and sorted for its first 100 / 50. Re-measured with EXPLAIN
-- ANALYZE in a rolled-back transaction (the gain is milliseconds, not user-felt time):
--   documents:     9.7 -> 0.034 ms with one house; 15.2 -> 0.66 ms with another house present.
--   conversations: with one house the old created_at index already serves the query
--                  (0.028 ms; the new index is 0.10 ms, no gain). With a second house
--                  interleaved (200,000 rows) it is 8.26 -> 1.90 ms (4.3x). The index
--                  helps only a database where houses share the table.
-- Additive, no data change.
CREATE INDEX IF NOT EXISTS procurement_conversations_restaurant_created_idx
  ON public.procurement_conversations (restaurant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS procurement_documents_restaurant_created_idx
  ON public.procurement_documents (restaurant_id, created_at DESC);
