import { useState, type FormEvent } from "react";
import { cn } from "../../lib/utils";

/**
 * An inventory row as the gateway sent it. Never read its `bottleSizeMl` or
 * `pourSizeMl` here: they end at 750 and 150, so they look stated when nobody did.
 */
export interface LinkGood {
  id: string;
  wineName?: string | null;
  display_name?: string | null;
  /** The good's own; null = nobody stated one. */
  bottle_size_ml?: number | null;
  /** Sent only once somebody confirmed it. */
  statedPourMl?: number | null;
  uom?: string | null;
  kind?: string | null;
  libraryKind?: string | null;
}

interface Props {
  name: string;
  good?: LinkGood | null;
  /** The house's confirmed pour. Only a wine uses it. */
  housePourMl: number | null;
  answer?: { label: string; ml: number | null };
  busy: boolean;
  /** No ml = one whole unit, which is right whatever the bottle holds. */
  onAnswer: (unit: "bottle" | "glass", ml: number | null) => void;
  /** False = not saved. */
  onBottleSize: (goodId: string, ml: number) => Promise<boolean>;
}

const NOT_WINE = ["beer", "spirit", "sake", "cider", "cocktail", "non_alcoholic"];
const read = (s: string) => Number(s.trim().replace(",", ".") || NaN);
const pill = (on: boolean) =>
  cn(
    "h-7 px-2.5 rounded-md text-[11px] font-bold border disabled:opacity-50",
    on ? "border-wine-600 bg-wine-600 text-white" : "border-gray-200 bg-white text-gray-600 hover:border-gray-300",
  );
const field = "h-7 w-20 rounded-md border border-gray-300 px-2";

/** How much one sale removes. A missing size is asked for. */
export function SaleSizeChoice({ name, good, housePourMl, answer, busy, onAnswer, onBottleSize }: Props) {
  const [asking, setAsking] = useState(false);
  const [pour, setPour] = useState("");
  const [bottle, setBottle] = useState("");
  const [wrong, setWrong] = useState(false);

  const uom = good?.uom || "bottle";
  if (!good || (uom !== "bottle" && uom !== "each"))
    return (
      <span className="text-[11px] text-gray-500">
        {good ? `Counted in ${uom}, not in bottles` : "This item was not read, so it cannot be sized"}
      </span>
    );

  const bottleMl = good.bottle_size_ml ?? null;
  const wine = (good.kind ?? "wine") === "wine" && !NOT_WINE.includes(good.libraryKind ?? "");
  const pourMl = good.statedPourMl ?? (wine ? housePourMl : null);
  const ready = bottleMl !== null && pourMl !== null && pourMl <= bottleMl;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const holds = bottleMl ?? read(bottle);
    const ml = read(pour);
    // The gateway's bounds: a sale is 10 ml or more, a bottle 50 to 18000 whole ml.
    const ok = ml >= 10 && ml <= holds && (bottleMl !== null || (Number.isInteger(holds) && holds >= 50 && holds <= 18000));
    setWrong(!ok);
    if (!ok || (bottleMl === null && !(await onBottleSize(good.id, holds)))) return;
    setAsking(false);
    onAnswer("glass", ml);
  };

  return (
    <>
      <button type="button" disabled={busy} className={pill(answer?.label === "bottle")} onClick={() => onAnswer("bottle", null)}>
        {uom === "each" ? "One piece" : bottleMl === null ? "One bottle" : `Bottle ${bottleMl}ml`}
      </button>
      {uom === "bottle" && (
        <button type="button" disabled={busy} className={pill(answer?.label === "glass")} onClick={() => (ready ? onAnswer("glass", pourMl) : setAsking(!asking))}>
          {answer?.label === "glass" ? `Glass ${answer.ml}ml` : ready ? `Glass ${pourMl}ml` : "Glass: size not set"}
        </button>
      )}
      {asking && (
        <form noValidate onSubmit={submit} aria-label={`Glass size for ${name}`} className="order-last basis-full flex items-center justify-end gap-2 flex-wrap text-[11px] text-gray-700">
          {bottleMl === null && (
            <label>
              One bottle holds <input inputMode="numeric" className={field} value={bottle} onChange={(e) => setBottle(e.target.value)} /> ml
            </label>
          )}
          <label>
            One glass is <input inputMode="decimal" className={field} value={pour} onChange={(e) => setPour(e.target.value)} /> ml
          </label>
          <button type="submit" disabled={busy} className={pill(false)}>
            Use this size
          </button>
          {wrong && (
            <span role="alert" className="font-semibold text-amber-700">
              In ml. A glass is 10 or more, and no more than its bottle.
            </span>
          )}
        </form>
      )}
    </>
  );
}
