import { useCallback, useEffect, useMemo, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { AuthShell, AuthCard } from "../components/brand/AuthShell";
import "../components/brand/auth-house.css";
import "../components/auth/door.css";
import { FieldSay } from "../components/auth/FieldSay";
import { ActGlyph } from "../components/mudavym/ActGlyph";
import { Arriving } from "../components/mudavym/Skeletons";
import { prefetchWhenIdle } from "../lib/stepPrefetch";
import { useAuth } from "../contexts/AuthContext";
import { usePublicDesign } from "../lib/mudavym/publicDesign";
import apiClient from "../services/api/client";
import {
  CHOOSER_SEARCH_ABOVE,
  cachedHouseName,
  orderForChooser,
  readHouseEnded,
  type ChooserHouse,
} from "../lib/houseMemory";

/**
 * Which house today? (ADR 0164, R7; the founder, 2026-09-18: "if they own
 * couple houses ... we let them choose which").
 *
 * The page after sign-in for a person with two or more houses whose device has
 * not used one of them within seven days, and for anyone whose access to the
 * house they were in has just ended. Someone with no house at all leaves it at
 * once: to /no-access if someone else ended a membership of theirs, to
 * /get-started if they never had one or ended their own. One large row per
 * house, the name and the
 * city and nothing else; this device's last house first, marked; one tap opens
 * it. Kept simple on purpose ("simple for people"): no role, no numbers, no
 * logos. It is the next leaf after sign-in, so it wears the sign-in page's
 * clothes: the same shell, the same public-door switch (`usePublicDesign`), the
 * same paper and seal when that switch is on (sketch 118).
 */

/** A sign-in is still kept on this device (the tokens were not cleared). */
function hasKeptSession(): boolean {
  try {
    return !!(
      window.localStorage.getItem("accessToken") ||
      window.localStorage.getItem("refreshToken")
    );
  } catch {
    return false;
  }
}

/**
 * A membership waiting for this person to accept it (ADR 0229 fork 13; the
 * founder, 2026-09-28, item 82, "Hold until accepted (Recommended)"): an
 * invite join granted it before their address was proved, so it grants
 * nothing until they say yes here.
 */
type HeldHouse = {
  /** The held membership itself, which acceptance names (not the house). */
  membershipId: string;
  id: string;
  name: string;
  city: string | null;
  role: "owner" | "manager" | "staff" | null;
};

type Load =
  | { state: "loading" }
  | {
      state: "ready";
      houses: ChooserHouse[];
      held: HeldHouse[];
      accessEnded: boolean;
    }
  | { state: "failed" };

const ROLE_WORD: Record<NonNullable<HeldHouse["role"]>, string> = {
  owner: "Owner",
  manager: "Manager",
  staff: "Staff",
};

export function ChooseHouse() {
  const { user, loading, logout, setActiveRestaurantId } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const on = usePublicDesign();
  // A person who picks no house is sent to open one: get-started.
  useEffect(() => prefetchWhenIdle(["get-started"]), []);

  const from = (
    location.state as { from?: { pathname?: string; search?: string } } | null
  )?.from;
  const destination =
    from?.pathname && from.pathname !== "/choose-house"
      ? `${from.pathname}${from.search ?? ""}`
      : "/";

  // Read once: the name comes from the list this device cached before the
  // house ended, because the fresh list no longer has it.
  const [ended] = useState(() => {
    const id = readHouseEnded();
    return id ? (cachedHouseName(id) ?? "that house") : null;
  });

  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [opening, setOpening] = useState<string | null>(null);
  const [refused, setRefused] = useState<{ id: string; say: string } | null>(
    null,
  );
  const [query, setQuery] = useState("");

  /** `quietly` re-reads under the list that is showing, so it does not blink out. */
  const fetchHouses = useCallback(async (quietly = false) => {
    if (!quietly) setLoad({ state: "loading" });
    try {
      const { data } = await apiClient.get("/auth/houses");
      const houses = Array.isArray(data?.houses)
        ? (data.houses as ChooserHouse[])
        : [];
      // Only `true` or `false` is an answer. Anything else (an older gateway
      // that does not send it) is read as "ended": /no-access with its way on
      // to /get-started is the safe side, never an invitation to open a
      // restaurant for someone who was removed from one.
      const accessEnded = data?.accessEnded !== false;
      // An older gateway sends no `held`: nothing is waiting.
      const held = Array.isArray(data?.held) ? (data.held as HeldHouse[]) : [];
      setLoad({ state: "ready", houses, held, accessEnded });
    } catch {
      if (!quietly) setLoad({ state: "failed" });
    }
  }, []);

  useEffect(() => {
    if (user) void fetchHouses();
  }, [user, fetchHouses]);

  const ordered = useMemo(
    () =>
      load.state === "ready"
        ? orderForChooser(load.houses, user?.userId)
        : null,
    [load, user?.userId],
  );

  const visible = useMemo(() => {
    if (!ordered) return [];
    const q = query.trim().toLocaleLowerCase();
    if (!q) return ordered.houses;
    return ordered.houses.filter(
      (h) =>
        h.name.toLocaleLowerCase().includes(q) ||
        (h.city ?? "").toLocaleLowerCase().includes(q),
    );
  }, [ordered, query]);

  // Signed out is signed out. A token still kept with no person read behind it
  // is a read that did not come back (a busy gateway answers 429), not a
  // signed-out visitor: sending that person to /login put them in a loop
  // between the sign-in and the first-house page (r65 F2). They wait here.
  const sessionNotRead = !loading && !user && hasKeptSession();
  if (!loading && !user && !sessionNotRead)
    return <Navigate to="/login" replace />;
  if (user?.emailVerified === false)
    return <Navigate to="/verify-email" replace />;
  // No house (ADR 0164, brackets 2026-09-25; the founder, round 4, item 16,
  // and round 5, item 26: "only people removed by someone else see
  // /no-access"): someone whose membership another person ended sees
  // /no-access; a verified account that never had a house, or that ended its
  // own (left, or deleted the house it owned), goes straight to /get-started
  // (ADR 0213). The server's record decides. This tab's note of a refusal
  // cannot: it saw that access ended, not who ended it, and an owner whose
  // own house was deleted is refused the same way a removed person is.
  // A membership waiting to be accepted keeps the person here (fork 13).
  if (
    load.state === "ready" &&
    load.houses.length === 0 &&
    load.held.length === 0
  )
    return (
      <Navigate
        to={load.accessEnded ? "/no-access" : "/get-started"}
        replace
      />
    );

  const open = async (house: ChooserHouse) => {
    if (opening) return;
    setRefused(null);
    setOpening(house.id);
    const ok = await setActiveRestaurantId(house.id);
    setOpening(null);
    if (ok) {
      navigate(destination, { replace: true });
      return;
    }
    setRefused({
      id: house.id,
      say: `We couldn't open ${house.name}. Try again, or choose another house.`,
    });
    void fetchHouses(true);
  };

  const accept = async (house: HeldHouse) => {
    if (opening) return;
    setRefused(null);
    setOpening(house.id);
    try {
      await apiClient.post("/auth/held-memberships/accept", {
        membershipId: house.membershipId,
      });
    } catch {
      setOpening(null);
      setRefused({
        id: house.id,
        say: `We couldn't add you to ${house.name}. Try again, or ask the house for a new invite.`,
      });
      void fetchHouses(true);
      return;
    }
    const ok = await setActiveRestaurantId(house.id);
    setOpening(null);
    if (ok) {
      navigate(destination, { replace: true });
      return;
    }
    // Joined is joined, even if the quiet re-read below fails: never offer it again.
    setLoad((now) =>
      now.state === "ready"
        ? {
            ...now,
            held: now.held.filter((h) => h.id !== house.id),
            houses: [
              ...now.houses.filter((h) => h.id !== house.id),
              { id: house.id, name: house.name, city: house.city },
            ],
          }
        : now,
    );
    // The join was made; only the opening failed. Saying nothing left the
    // person on a list with no word of why they were not let in.
    setRefused({
      id: house.id,
      say: `You joined ${house.name}, but we couldn't open it. Try again.`,
    });
    void fetchHouses(true);
  };

  // Said under the row that was pressed; above the list once that row is gone.
  const beside = (id: string) =>
    refused?.id === id ? (
      <FieldSay id={`refused-${id}`} error={refused.say} lines={0} />
    ) : null;
  const rowStands =
    refused !== null &&
    load.state === "ready" &&
    (visible.some((h) => h.id === refused.id) ||
      load.held.some((h) => h.id === refused.id));

  const ink1 = on ? "!text-inkm-1" : "text-gray-900";
  const ink3 = on ? "!text-inkm-4" : "text-gray-500";

  return (
    <AuthShell
      title="Which house today?"
      // Its line is held while the account is read.
      subtitle={user?.email ? `Signed in as ${user.email}` : "\u00a0"}
      house={on}
      className="door-top"
    >
      <AuthCard house={on}>
        {ended && (
          <p
            role="status"
            className={`mb-5 text-sm ${on ? "!text-inkm-2" : "text-gray-700"}`}
          >
            Your access to {ended} has ended.
          </p>
        )}

        {refused && !rowStands && (
          <FieldSay
            id="refused"
            error={refused.say}
            lines={0}
            className="mb-4"
          />
        )}

        {sessionNotRead && (
          <div className="space-y-3">
            <p
              role="status"
              className={`text-sm ${on ? "!text-inkm-2" : "text-gray-700"}`}
            >
              We couldn't reach your account just now. You are still signed in;
              give it a moment.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className={
                on
                  ? "inline-flex min-h-11 items-center text-sm font-medium text-seal underline underline-offset-4"
                  : "inline-flex min-h-11 items-center text-sm font-medium text-wine-600 underline underline-offset-4"
              }
            >
              Try again
            </button>
          </div>
        )}

        {!sessionNotRead && load.state === "loading" && (
          <Arriving
            ready={false}
            label="Opening your houses…"
            shape={
              <div className="space-y-3">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="mdv-skel__block"
                    style={{ height: 84 }}
                  />
                ))}
              </div>
            }
          >
            {null}
          </Arriving>
        )}

        {load.state === "failed" && (
          <div className="space-y-3">
            <p
              role="alert"
              className={`text-sm ${on ? "!text-inkm-2" : "text-gray-700"}`}
            >
              We couldn't read your houses just now.
            </p>
            <button
              type="button"
              onClick={() => void fetchHouses()}
              className={
                on
                  ? "inline-flex min-h-11 items-center text-sm font-medium text-seal underline underline-offset-4"
                  : "inline-flex min-h-11 items-center text-sm font-medium text-wine-600 underline underline-offset-4"
              }
            >
              Try again
            </button>
          </div>
        )}

        {load.state === "ready" && load.held.length > 0 && (
          <section className="mb-6" aria-labelledby="held-heading">
            <h2
              id="held-heading"
              className={`mb-1 text-lg font-semibold ${ink1}`}
            >
              Waiting for you
            </h2>
            <p className={`mb-3 text-sm ${ink3}`}>
              From an invite. Nothing opens until you join. If you do not know a
              house, leave it.
            </p>
            <ul className="space-y-3" aria-label="Houses waiting for you">
              {load.held.map((house) => (
                <li
                  key={house.id}
                  className={[
                    "rounded-xl border px-5 py-4",
                    on
                      ? "border-paper-2 bg-paper-0"
                      : "border-gray-200 bg-white",
                  ].join(" ")}
                >
                  <span
                    className={`block text-lg font-semibold leading-snug ${ink1}`}
                  >
                    {house.name}
                  </span>
                  <span className={`mt-1 block text-sm ${ink3}`}>
                    {[house.city, house.role ? ROLE_WORD[house.role] : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <button
                    type="button"
                    onClick={() => void accept(house)}
                    disabled={opening !== null && opening !== house.id}
                    aria-busy={opening === house.id || undefined}
                    className={
                      on
                        ? "mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-seal px-4 py-2 text-sm font-medium text-paper-0 choose-row hover:bg-seal-deep active:scale-[0.98] disabled:opacity-60"
                        : "inline-flex min-h-11 items-center mt-3 text-sm font-medium text-wine-600 underline underline-offset-4 disabled:opacity-60"
                    }
                  >
                    {opening === house.id ? (
                      <span className="inline-flex items-center gap-2">
                        <ActGlyph state="busy" />
                        {`Joining ${house.name}…`}
                      </span>
                    ) : (
                      `Join ${house.name}`
                    )}
                  </button>
                  {beside(house.id)}
                </li>
              ))}
            </ul>
          </section>
        )}

        {ordered && ordered.houses.length > CHOOSER_SEARCH_ABOVE && (
          <label className="mb-4 block">
            <span className="sr-only">Find a house</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a house"
              className={
                on
                  ? "block w-full rounded-xl border border-paper-2 bg-paper-0 px-4 py-3 text-inkm-1 placeholder:text-inkm-3 focus:outline-none"
                  : "block w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-gray-900 placeholder:text-gray-400 focus:outline-none focus:border-wine-600"
              }
            />
          </label>
        )}

        {ordered && ordered.houses.length > 0 && (
          <ul className="mdv-handed space-y-3" aria-label="Your houses">
            {visible.map((house) => {
              const last = house.id === ordered.lastOpenedId;
              return (
                <li key={house.id}>
                  <button
                    type="button"
                    onClick={() => void open(house)}
                    disabled={opening !== null && opening !== house.id}
                    aria-busy={opening === house.id || undefined}
                    aria-describedby={last ? `last-${house.id}` : undefined}
                    className={[
                      "choose-row relative min-h-11 w-full rounded-xl border px-5 py-4 text-left active:scale-[0.99] disabled:opacity-60",
                      on
                        ? last
                          ? "min-h-11 border-seal bg-paper-0 hover:bg-seal-tint"
                          : "border-paper-2 bg-paper-0 hover:border-seal hover:bg-seal-tint"
                        : last
                          ? "border-wine-600 bg-white hover:bg-wine-50"
                          : "border-gray-200 bg-white hover:border-wine-300 hover:bg-wine-50",
                    ].join(" ")}
                  >
                    <span
                      className={`block text-lg font-semibold leading-snug ${ink1}`}
                      style={
                        on
                          ? {
                              fontFamily:
                                "'Fraunces', Georgia, 'Times New Roman', serif",
                            }
                          : undefined
                      }
                    >
                      {opening === house.id && (
                        <span className="sr-only">Opening </span>
                      )}
                      {house.name}
                    </span>
                    {house.city && (
                      <span className={`mt-1 block text-sm ${ink3}`}>
                        {house.city}
                      </span>
                    )}
                    {opening === house.id && (
                      <span className="absolute right-5 top-5 text-seal">
                        <ActGlyph state="busy" />
                      </span>
                    )}
                    {last && (
                      <span
                        id={`last-${house.id}`}
                        className={`mt-1 block text-sm font-medium ${on ? "!text-seal" : "text-wine-600"}`}
                      >
                        Last opened here
                      </span>
                    )}
                  </button>
                  {beside(house.id)}
                </li>
              );
            })}
            {visible.length === 0 && (
              <li className={`text-sm ${ink3}`}>No house matches “{query}”.</li>
            )}
          </ul>
        )}

        <p className={`mt-8 text-center text-sm ${ink3}`}>
          Not you?{" "}
          <button
            type="button"
            onClick={() =>
              void logout().then((out) => {
                // `false`: the person kept their unsent changes and stayed
                // signed in (ADR 0241) — nothing to navigate to.
                if (out) navigate("/login", { replace: true });
              })
            }
            className={
              on
                ? "inline-flex min-h-11 items-center font-medium text-seal underline underline-offset-4 hover:text-seal-deep"
                : "inline-flex min-h-11 items-center font-medium text-wine-600 underline underline-offset-4 hover:text-wine-700"
            }
          >
            Sign out
          </button>
        </p>
      </AuthCard>
    </AuthShell>
  );
}
