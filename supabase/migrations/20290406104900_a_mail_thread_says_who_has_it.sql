-- A Mail thread says who has it (r111 mail-gap g2).
--
-- WHY
-- ---
-- Owners and managers may all answer every thread (ADR 0357), and nothing said
-- who was answering one. #2663 catches a collision only at Send ("a newer
-- letter in this thread"), after two people have both written. Front's
-- assignment and Help Scout's "Assigned to" put a name on the conversation
-- before anyone writes; this is that name.
--
-- WHAT
-- ----
-- One row per thread a person of this house has: (house, person_key,
-- thread_key) -> held_by, held_at. person_key is the key the Mail list draws
-- (vendor:<provider uuid> | team:<address> | guest:<address>), the same shape
-- mail_thread_seen keeps. mail_thread_take writes it in one statement:
--   - nobody has it, or the same person already has it: the row is written;
--   - someone else has it: nothing changes unless p_take_over AND p_expect is
--     the person the caller was shown as holding it (a compare-and-swap), and
--     the row that stands comes back with taken = false, so the gateway can
--     answer 409 with that person's name and time. A take-over that was shown
--     an out-of-date holder changes nothing: the caller sees who has it NOW.
--     Two people taking at once cannot both win: the row's holder decides.
-- A release is a DELETE by the gateway that names the holder it expects (the
-- caller, or the person they were shown), so a stale "Let it go" cannot delete
-- somebody else's hold.
--
-- The session's call (2026-11-07 /goal). Rejected: presence heartbeats (a
-- timer per open tab, and "someone is looking" is not "someone has it"), and a
-- lock on Send (#2663 already warns, and a lock strands a thread when its
-- holder leaves).
--
-- ACCESS: RLS on, no client grants; service_role only, like mail_thread_seen.
-- The house and the caller come from the token, never from the browser.

CREATE TABLE IF NOT EXISTS public.mail_thread_holders (
  restaurant_id uuid NOT NULL
    REFERENCES public.restaurants(id) ON DELETE CASCADE,
  person_key text NOT NULL,
  thread_key text NOT NULL
    CHECK (char_length(thread_key) BETWEEN 1 AND 500),
  -- public.users.id (never auth.users); no foreign key, like mail_thread_seen.
  held_by uuid NOT NULL,
  held_at timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id, person_key, thread_key),
  CONSTRAINT mail_thread_holders_person_key_shape CHECK (
    char_length(person_key) <= 330
    AND (person_key ~ '^vendor:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         OR person_key ~ '^(team|guest):[^[:space:]:@]+@[^[:space:]:@]+$')
  )
);

COMMENT ON TABLE public.mail_thread_holders IS
  'Per house, person and thread: who of the house has it (r111 mail-gap g2). '
  'Written through mail_thread_take; released by the gateway. A holder who is no '
  'longer an owner or a manager of the house reads as nobody. '
  '(a_mail_thread_says_who_has_it)';

-- "Mine": the threads one person has, in one house.
CREATE INDEX IF NOT EXISTS idx_mail_thread_holders_held_by
  ON public.mail_thread_holders (restaurant_id, held_by);

ALTER TABLE public.mail_thread_holders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.mail_thread_holders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.mail_thread_holders TO service_role;


-- Give a thread to p_to (the caller, or the person it is given to). Returns the
-- row that stands after the call, and whether p_to has it now.
CREATE OR REPLACE FUNCTION public.mail_thread_take(
  p_restaurant_id uuid,
  p_person_key text,
  p_thread_key text,
  p_to uuid,
  p_take_over boolean DEFAULT false,
  -- the holder the caller was shown; a take-over moves the thread only from them
  p_expect uuid DEFAULT NULL
) RETURNS TABLE(held_by uuid, held_at timestamp with time zone, taken boolean)
    LANGUAGE plpgsql VOLATILE SECURITY INVOKER
    SET search_path = ''
    AS $$
-- the OUT columns share names with the table's; a bare name is the column
#variable_conflict use_column
BEGIN
  RETURN QUERY
  INSERT INTO public.mail_thread_holders AS h (restaurant_id, person_key, thread_key, held_by, held_at)
  VALUES (p_restaurant_id, p_person_key, p_thread_key, p_to, now())
  ON CONFLICT (restaurant_id, person_key, thread_key) DO UPDATE
     SET held_by = EXCLUDED.held_by,
         -- the same person taking it again keeps the time they first took it
         held_at = CASE WHEN h.held_by = EXCLUDED.held_by THEN h.held_at ELSE EXCLUDED.held_at END
   WHERE h.held_by = EXCLUDED.held_by
      OR (p_take_over IS TRUE AND h.held_by IS NOT DISTINCT FROM p_expect)
  RETURNING h.held_by, h.held_at, true;
  IF FOUND THEN
    RETURN;
  END IF;
  -- Someone else has it and this was not a take-over from them: say who, change nothing.
  RETURN QUERY
  SELECT h.held_by, h.held_at, false
  FROM public.mail_thread_holders h
  WHERE h.restaurant_id = p_restaurant_id
    AND h.person_key = p_person_key
    AND h.thread_key = p_thread_key;
END
$$;

REVOKE ALL ON FUNCTION public.mail_thread_take(uuid, text, text, uuid, boolean, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mail_thread_take(uuid, text, text, uuid, boolean, uuid)
  TO service_role;
