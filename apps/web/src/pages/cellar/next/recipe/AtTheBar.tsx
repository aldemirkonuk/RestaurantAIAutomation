/**
 * "At the bar" on /cocktails (r114 drinks-g2), any role: the house's own cards in large type for the well, read only.
 * LearnSpecs hides the spec until Space and the sheet is the editor; this is the spec itself, one drink at a time, in the
 * list's shown order (its sort and filters), starting on the open row. It reads GET drinks/cards, which carries no money at any
 * key, so it is the same for every role.
 *
 * MOTION (the content only, never the Sheet, which has no exit animation, ADR 0112). Next: the outgoing content goes
 * translateX 0 to -24 px and opacity 1 to 0 in 120 ms; the incoming comes from +24 px in 200 ms. Prev mirrors. A new step finishes
 * the running animations first, so none queue up. Under reduced motion the swap is instant, the content never follows a finger,
 * and a swipe still steps. The content room is held at the tallest card's height (LearnSpecs' probe), so Prev and Next never move.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Sheet } from '../../../../components/mudavym/Sheet';
import { useAuth } from '../../../../contexts/AuthContext';
import { useReducedMotion } from '../../../../lib/mudavym/motion';
import { dishesApi, type CocktailRecipe, type DrinkCard } from '../../../../services/api/recipes';
import { PhotoFrame } from './DrinkPhoto';
import MeasureChips, { useMeasure } from './MeasureChips';
import { MEASURE_FOOT, converts, inMeasure, type Measure } from './measureDialect';
import { isPieceShare, pieceAmount } from './pieceShare';
import { cardAllergens } from './RecipeCard';
import { methodWord } from './learnBoxes';
import { endStates, findDrinks, inShownOrder, startAt, step } from './atTheBarRules';
import { useStepSwipe } from './useStepSwipe';
import { WAKE_DIM, useWakeLock } from './useWakeLock';

export const BAR_UNREAD = 'The specs could not be read just now, so nothing is shown rather than a shorter list.';
export const BAR_EMPTY = 'No drink on the list has a saved recipe, so there is nothing to show here.';

const OUT_EASE = 'cubic-bezier(0.4, 0, 1, 1)';
const IN_EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** The card's allergen sentence over the list's row shape (the one RecipeBook says too): a failed read is never free. */
const allergenWords = (a: DrinkCard['allergens']) =>
  cardAllergens(a.readable ? ({ readable: true, allergens: a.status, allergensUnstatedBy: a.unstatedBy } as unknown as CocktailRecipe['whatIsIn']) : { readable: false, sentence: '' });

function Face({ c, measure }: { c: DrinkCard; measure: Measure }) {
  const word = methodWord(c.method);
  const manyServes = c.yieldServes > 1;
  return (
    <>
      <h3 className="cl-bar-name">{c.name}</h3>
      <p className="cl-dim">{[c.glass, word].filter(Boolean).join(' · ') || ' '}</p>
      <ol className="cl-bar-lines">
        {c.lines.map((l, i) => (
          <li key={i}>
            <b className="cl-num">{(isPieceShare(l) && pieceAmount(l.qty)) || inMeasure(l.qty, l.unit, measure, manyServes)}</b> {l.name ?? l.label}
          </li>
        ))}
      </ol>
      {c.garnish ? <p className="cl-bar-line">Garnish: {c.garnish}</p> : null}
      {c.method ? <p className="cl-bar-line cl-bar-method">{c.method}</p> : null}
      <p className="cl-bar-line cl-dim" data-testid="bar-allergens">{allergenWords(c.allergens)}</p>
      {converts(c.lines, measure, manyServes) ? <p className="cl-note" data-testid="bar-measure-foot">{MEASURE_FOOT}</p> : null}
      {c.photoUrl ? <PhotoFrame url={c.photoUrl} alt={c.name} testId="bar-photo" /> : null}
    </>
  );
}

export interface AtTheBarProps {
  open: boolean;
  onClose: () => void;
  /** The list's drinks as it shows them now: its sort and filters set the order. */
  shownIds: string[];
  /** The row the list has open; the view starts on it. */
  openId: string | null;
}

export default function AtTheBar({ open, onClose, shownIds, openId }: AtTheBarProps) {
  const { activeRestaurantId } = useAuth();
  const reduced = useReducedMotion();
  const [measure, setMeasure] = useMeasure();
  const [read, setRead] = useState<'reading' | 'unread' | 'done'>('reading');
  const [cards, setCards] = useState<DrinkCard[]>([]);
  const [at, setAt] = useState(0);
  const [room, setRoom] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const goal = useRef(0);
  const exit = useRef<{ commit: () => void } | null>(null);
  const bodyEl = useRef<HTMLDivElement | null>(null);
  const probe = useRef<HTMLDivElement>(null);
  const ask = useRef(0);
  const dims = useWakeLock(open);

  // The list as it is when the view opens: a later sort or filter does not reshuffle a drink being read.
  const opening = useRef({ shownIds, openId });
  opening.current = { shownIds, openId };

  useEffect(() => {
    if (!open) return;
    if (!activeRestaurantId) return;
    const mine = ++ask.current;
    // A reopen starts empty: the last open's cards (maybe another house's) never stand in for this read.
    setCards([]);
    setAt(0);
    goal.current = 0;
    setRead('reading');
    setQuery('');
    dishesApi
      .drinkCards(activeRestaurantId)
      .then((all) => {
        if (mine !== ask.current) return;
        const shown = inShownOrder(all, opening.current.shownIds);
        const first = startAt(shown, opening.current.openId);
        goal.current = first;
        setCards(shown);
        setAt(first);
        setRead('done');
      })
      .catch(() => {
        if (mine === ask.current) setRead('unread');
      });
    return () => {
      ask.current += 1;
    };
  }, [open, activeRestaurantId]);

  const finishRunning = () => {
    exit.current?.commit();
    bodyEl.current?.getAnimations?.().forEach((a) => a.finish());
  };

  const go = useCallback(
    (dir: 'next' | 'prev', fromPx = 0) => {
      const el = bodyEl.current;
      finishRunning();
      const from = goal.current;
      const to = step(from, cards.length, dir);
      if (to === from) return;
      goal.current = to;
      if (reduced || !el || typeof el.animate !== 'function') {
        setAt(to);
        return;
      }
      const sign = dir === 'next' ? -1 : 1;
      const out = el.animate(
        [
          { transform: `translateX(${fromPx}px)`, opacity: 1 },
          { transform: `translateX(${sign * 24}px)`, opacity: 0 },
        ],
        { duration: 120, easing: OUT_EASE, fill: 'forwards' },
      );
      let done = false;
      const commit = () => {
        if (done) return;
        done = true;
        exit.current = null;
        out.cancel();
        flushSync(() => setAt(to));
        el.animate(
          [
            { transform: `translateX(${-sign * 24}px)`, opacity: 0 },
            { transform: 'translateX(0px)', opacity: 1 },
          ],
          { duration: 200, easing: IN_EASE },
        );
      };
      exit.current = { commit };
      out.onfinish = commit;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards.length, reduced],
  );

  const jump = (i: number) => {
    finishRunning();
    goal.current = i;
    setAt(i);
    setQuery('');
  };

  const { canPrev, canNext, note } = endStates(at, cards.length);
  const swipeRef = useStepSwipe({ reduced, canPrev, canNext, onStep: go });
  const holdBody = useCallback(
    (node: HTMLDivElement | null) => {
      bodyEl.current = node;
      swipeRef(node);
    },
    [swipeRef],
  );

  // The tallest card, laid out once in a hidden probe and held, so the buttons below never move (LearnSpecs' method).
  useLayoutEffect(() => {
    const measureAll = () => {
      const tallest = Math.max(0, ...[...(probe.current?.children ?? [])].map((c) => (c as HTMLElement).offsetHeight));
      setRoom(tallest || null);
    };
    measureAll();
    if (cards.length === 0 || !bodyEl.current || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measureAll);
    watch.observe(bodyEl.current);
    return () => watch.disconnect();
  }, [cards, measure]);

  useEffect(() => {
    if (!open || cards.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === 'ArrowRight' || e.key === 'j' || e.key === 'J') go('next');
      else if (e.key === 'ArrowLeft' || e.key === 'k' || e.key === 'K') go('prev');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, cards.length, go]);

  const card = cards[at] ?? null;
  const hits = findDrinks(cards, query);
  const left = opening.current.shownIds.length - cards.length;

  return (
    <Sheet
      open={open}
      onClose={onClose}
      label="At the bar"
      eyebrow="The house’s own cards"
      title="At the bar"
      footer={
        read === 'done' && cards.length > 0 ? (
          <div className="cl-bar-foot" data-testid="bar-foot">
            <button type="button" className="cl-btn cl-focus cl-bar-step" onClick={() => go('prev')} disabled={!canPrev} aria-label="Previous drink" data-testid="bar-prev">‹</button>
            <span className="cl-dim cl-num" data-testid="bar-count">{at + 1} of {cards.length}</span>
            <button type="button" className="cl-btn cl-focus cl-bar-step" onClick={() => go('next')} disabled={!canNext} aria-label="Next drink" data-testid="bar-next">›</button>
            <span className="cl-note cl-bar-end" role="status" data-testid="bar-end">{note ?? ''}</span>
          </div>
        ) : undefined
      }
    >
      {read === 'reading' ? <p className="cl-note" role="status">Reading the specs…</p> : null}
      {read === 'unread' ? <p className="cl-note" role="alert" data-testid="bar-unread">{BAR_UNREAD}</p> : null}
      {read === 'done' && cards.length === 0 ? <p className="cl-note" data-testid="bar-empty">{BAR_EMPTY}</p> : null}
      {dims && read === 'done' ? <p className="cl-note" data-testid="bar-dim">{WAKE_DIM}</p> : null}
      {read === 'done' && cards.length > 0 && card ? (
        <div className="cl-bar" data-testid="bar-sheet">
          <div className="cl-bar-tools" data-noswipe>
            <MeasureChips value={measure} onChange={setMeasure} testId="bar-measure" />
            <label className="cl-bar-find">
              <span className="cl-note">Go to a drink</span>
              <input
                type="text"
                className="cl-input cl-focus"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && hits[0] !== undefined) jump(hits[0]);
                }}
                data-testid="bar-find"
                autoComplete="off"
              />
            </label>
            {query.trim() ? (
              <ul className="cl-bar-hits" data-testid="bar-hits">
                {hits.length === 0 ? <li className="cl-note">No drink on the list by that name.</li> : null}
                {hits.map((i) => (
                  <li key={cards[i].cocktailId}>
                    <button type="button" className="cl-btn cl-focus" onClick={() => jump(i)} data-testid={`bar-hit-${cards[i].cocktailId}`}>
                      {cards[i].name}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="cl-bar-probe" ref={probe} aria-hidden="true">
            {cards.map((c) => (
              <div key={c.cocktailId} className="cl-bar-probe-card">
                <Face c={c} measure={measure} />
              </div>
            ))}
          </div>
          <div className="cl-bar-body" ref={holdBody} style={room ? { minHeight: room } : undefined} data-testid="bar-body" data-drink={card.cocktailId}>
            <Face c={card} measure={measure} />
          </div>
          {left > 0 ? (
            <p className="cl-note" data-testid="bar-missing">
              {left} {left === 1 ? 'drink' : 'drinks'} on the list {left === 1 ? 'has' : 'have'} no saved recipe, so {left === 1 ? 'it is' : 'they are'} not here.
            </p>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}
