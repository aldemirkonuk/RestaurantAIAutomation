/**
 * A recipe seen without leaving the good (r114 g5). One lazy mount of the recipe sheet in the stock Sheet, used by
 * "Made here" (over the page) and by "Used in" (stacked over the drawer): the stock entrance, no exit animation,
 * no stagger. A dirty recipe keeps the Sheet's own tear. Staff get the recipe sheet's own money withholding.
 *
 * A recipe line that opens a good (`/inventory?open=`, itemDishes `inventoryHref`) is caught here when the caller
 * names `onOpenGood`: the peek closes and the caller steps to that good, rather than `?open=` changing under it.
 * Ctrl, Cmd, Shift, Alt and a middle click keep the link's own behaviour.
 */
import { lazy, Suspense, type MouseEvent } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { Sheet } from '@/components/mudavym';

const RecipeSheet = lazy(() => import('../../cellar/next/recipe/RecipeSheet'));

export type PeekTarget = { dishId: string } | { cocktailId: string };

const GOOD_LINK = /^\/inventory\?open=([^&#]+)/;

/** A plain primary click: the only one a peek may take over from a link. */
export const isPlainClick = (e: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

export default function RecipePeek({
  target,
  name,
  eyebrow,
  pageHref,
  onClose,
  onOpenGood,
}: {
  target: PeekTarget;
  name: string;
  eyebrow: string;
  /** Where the same recipe opens on its own page. */
  pageHref: string | null;
  onClose: () => void;
  onOpenGood?: (inventoryId: string) => void;
}) {
  const routed = useInRouterContext();
  const catchGood = (e: MouseEvent) => {
    if (!onOpenGood || e.defaultPrevented || !isPlainClick(e)) return;
    const a = (e.target as HTMLElement).closest?.('a[href]');
    const m = a ? GOOD_LINK.exec(a.getAttribute('href') ?? '') : null;
    if (!m) return;
    e.preventDefault();
    onClose();
    onOpenGood(decodeURIComponent(m[1]));
  };
  return (
    <Sheet
      open
      onClose={onClose}
      bodyClassName="iv-sheet-body"
      label={`The recipe of ${name}, and the recipes that draw it. Leaving changes nothing that was not saved.`}
      eyebrow={eyebrow}
      title={name}
    >
      <div onClickCapture={catchGood} data-testid="recipe-peek">
        {pageHref ? (
          <p className="iv-note">
            {routed ? (
              <Link to={pageHref} className="iv-linkish iv-focus">Open on its page</Link>
            ) : (
              <a href={pageHref} className="iv-linkish iv-focus">Open on its page</a>
            )}
          </p>
        ) : null}
        <Suspense fallback={<p className="iv-said">Reading the recipe…</p>}>
          <RecipeSheet {...target} />
        </Suspense>
      </div>
    </Sheet>
  );
}
