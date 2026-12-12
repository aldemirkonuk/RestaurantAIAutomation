/**
 * "Make a draft with these till prices" (r113 menu-g2, D2). Under the till's
 * sentences, for an owner or a manager: the lines ticked beside their till
 * sentence (nothing is pre-ticked: a happy-hour mode can be most of the
 * rings) go to POST /menu-versions/:restaurantId/till-prices/draft as ids
 * only. The server reads the till again, makes a NEW draft, and the existing
 * make-current plan opens for it: the house's prices move only there. Lines
 * the server copied as they were are said, each with its reason.
 *
 * Motion: the sentence that says what was made settles in (`mdv-settle`,
 * 320 ms, 6 px rise, none under reduced motion). Nothing else moves.
 */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { tillPricesIntoDraft, type TillDraftSkip, type TillPriceDraft } from '../../../services/api/menus';
import { MenuPlan } from './MenuPlan';
import { deviceZone } from './menu-clock';
import './menu-settle.css';

function refusal(err: unknown): { words: string; skipped: TillDraftSkip[] } {
  const d = (err as { response?: { data?: { message?: unknown; skipped?: unknown } } })?.response?.data;
  const said = Array.isArray(d?.message) ? d?.message[0] : d?.message;
  const skipped = Array.isArray(d?.skipped) ? (d?.skipped as TillDraftSkip[]) : [];
  return {
    words: typeof said === 'string' && said ? said : `The draft was not made (${err instanceof Error ? err.message : 'no reason given'}).`,
    skipped,
  };
}

/** "Not changed: Barolo (the till's price fits neither its glass nor its bottle; change it by hand)." */
export function skippedWords(skipped: TillDraftSkip[]): string | null {
  if (skipped.length === 0) return null;
  return `Not changed: ${skipped.map((s) => `${s.name ?? 'a line no longer on the menu'} (${s.why})`).join('; ')}.`;
}

export function madeWords(made: TillPriceDraft): string {
  const n = made.changed.length;
  return `Made the draft "${made.name}": ${n} line${n === 1 ? '' : 's'} take${n === 1 ? 's' : ''} the till's price. No price has changed yet; the plan below shows what Make current would do.`;
}

export function MenuTillDraft({ restaurantId, menuId, picked, onMade }: { restaurantId: string; menuId: string; picked: string[]; onMade: () => void }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<TillPriceDraft | null>(null);
  const [refused, setRefused] = useState<{ words: string; skipped: TillDraftSkip[] } | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  const go = async () => {
    if (busy || picked.length === 0) return;
    setBusy(true);
    setRefused(null);
    setSaid(null);
    try {
      // The device's zone names the draft only when the house has none, the clock this page then says it uses.
      const reply = await tillPricesIntoDraft(restaurantId, { menuId, lineIds: picked, deviceZone: deviceZone() });
      setMade(reply);
      onMade();
      void queryClient.invalidateQueries({ queryKey: ['menu', 'versions'] });
    } catch (err) {
      setRefused(refusal(err));
    } finally {
      setBusy(false);
    }
  };

  const skippedSaid = made ? skippedWords(made.skipped) : refused ? skippedWords(refused.skipped) : null;
  return (
    <section style={{ marginTop: 8 }} data-testid="menu-till-draft">
      <button
        type="button"
        className="cl-btn cl-focus"
        style={{ minHeight: 44 }}
        disabled={busy || picked.length === 0}
        aria-busy={busy}
        onClick={go}
        data-testid="menu-till-draft-go"
      >
        {busy ? 'Making the draft…' : 'Make a draft with these till prices'}
      </button>
      {refused ? (
        <p role="alert" className="cl-said" style={{ marginTop: 6 }} data-testid="menu-till-draft-refused">
          {refused.words}
        </p>
      ) : null}
      {made ? (
        <p role="status" className="cl-said mdv-settle" style={{ marginTop: 6 }} data-testid="menu-till-draft-made">
          {madeWords(made)}
        </p>
      ) : null}
      {skippedSaid ? (
        <p className="cl-note" style={{ marginTop: 4, fontSize: 12 }} data-testid="menu-till-draft-skipped">
          {skippedSaid}
        </p>
      ) : null}
      {said ? (
        <p role="status" className="cl-said" style={{ marginTop: 6 }} data-testid="menu-till-draft-said">
          {said}
        </p>
      ) : null}
      {made ? (
        <MenuPlan
          key={made.menuId}
          menuId={made.menuId}
          canManage
          onCancel={() => {
            setMade(null);
            setSaid(`The draft "${made.name}" is kept under Menus kept; no price changed.`);
          }}
          onDone={() => {
            setMade(null);
            setSaid(`"${made.name}" is the current menu now.`);
            void queryClient.invalidateQueries({ queryKey: ['menu'] });
          }}
        />
      ) : null}
    </section>
  );
}
