/**
 * The kept source of the current menu, shown with its lines (r107 menu-8, DD-r105-16 PR 2).
 *
 * A person checking the lines against the menu they came from had to open the file in
 * another tab and flip between the two. This holds the kept file on the same page: a photo
 * as a photo, a PDF in a frame, and for a file that cannot be shown (a spreadsheet) it says
 * so in words. Owner or manager only, like the route that signs the link. It leaves with no
 * exit animation, and the room it will fill has one fixed height from the click (a photo is
 * fitted inside it, never sized by it), so the lines below do not jump when it lands.
 *
 * The link is signed and short-lived (`getMenuSourceUrl`); it is asked for only once the pane
 * is opened, and a link in hand is kept: coming back to the window does not ask for a new one
 * (a new token changes the address, and a PDF being read would reload at page 1). It is asked
 * for again only when the file fails to load, once, or when the pane is opened after the link
 * has run out. A link that could not be had says why and offers to ask again (ADR 0020).
 *
 * r110 menu-g4: `page` opens a PDF at that page (`#page=N`). A new page is an instant swap
 * of the frame in the same box (no animation, no change of size). A photo is one page, so it
 * is always shown whole; several photos are kept as one PDF, so they take the PDF path.
 */
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getMenuSourceUrl } from '../../../services/api/menus';
import { reasonOf } from './MenuVersions';

export const SOURCE_PANE_HEIGHT = 420;

/** The kept file's link opened at `page`, or as it is when no page is known. */
export function atPage(url: string, page: number | null | undefined): string {
  if (!page || !Number.isInteger(page) || page < 1) return url;
  return `${url.split('#')[0]}#page=${page}`;
}

export function MenuSourcePane({
  menuId,
  mime,
  open,
  onToggle,
  canManage,
  fold = false,
  page = null,
}: {
  menuId: string;
  mime: string | null;
  open: boolean;
  onToggle: () => void;
  canManage: boolean;
  /** Fold the room open and shut with the house fold (the review's narrow layout) instead of mounting it. */
  fold?: boolean;
  /** The page to open a PDF at (r110 menu-g4); null opens it as it is. */
  page?: number | null;
}) {
  // A folded pane stays mounted once opened, so closing folds the page away rather than blanking it.
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) setShown(true);
  }, [open]);
  const link = useQuery({
    queryKey: ['menu', 'source-link', menuId],
    enabled: open && canManage,
    queryFn: () => getMenuSourceUrl(menuId),
    // Every call signs a fresh token, so a new link changes the src and reloads the file (a PDF back to page 1).
    // Keep the one link; it is asked again only when the pane is opened after it ran out, or the file fails (below).
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const { refetch, dataUpdatedAt } = link;
  const expiresIn = link.data?.expiresInSeconds ?? null;
  // Opened again after the link ran out: ask once more. (Only on the open, so a link in use is never swapped.)
  const askedAgain = useRef(false);
  useEffect(() => {
    askedAgain.current = false;
    if (open && canManage && expiresIn !== null && Date.now() - dataUpdatedAt >= expiresIn * 1000) void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a change of open decides this
  }, [open]);
  // The file would not load (a link that ran out under a pane left open): ask once more, never in a loop.
  const fileFailed = () => {
    if (askedAgain.current) return;
    askedAgain.current = true;
    void refetch();
  };
  const kind = mime === 'application/pdf' ? 'pdf' : mime?.startsWith('image/') ? 'image' : 'other';
  // The frame is keyed by its address, so a jump to another page loads the file again. By then the signed
  // link may have run out (it lasts `expiresInSeconds`, 300 at the gateway), and a dead link shows the
  // storage's JSON error in the frame, not words (ADR 0020, r110 review R6). So a link nearing its end is
  // asked for again first, and the frame moves to the new page only once it has the fresh one.
  const [framePage, setFramePage] = useState(page);
  useEffect(() => {
    if (page === framePage) return;
    let live = true;
    const ttl = Math.max(0, (link.data?.expiresInSeconds ?? 300) - 60) * 1000;
    if (kind === 'pdf' && link.data && Date.now() - link.dataUpdatedAt > ttl) {
      void link.refetch().then(() => live && setFramePage(page));
    } else setFramePage(page);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, framePage, link.dataUpdatedAt]);
  if (!canManage) return null;
  const region = (
        <div
          id="menu-source-view"
          role="region"
          aria-label="The kept menu"
          style={{ marginTop: 10, height: SOURCE_PANE_HEIGHT, position: 'relative', border: '1px solid var(--paper-2)', borderRadius: 10, overflow: 'auto' }}
        >
          {link.isError ? (
            <div role="alert" style={{ padding: 14, display: 'grid', gap: 8, justifyItems: 'start' }} data-testid="menu-source-error">
              <p className="cl-said">{reasonOf(link.error)}</p>
              <button type="button" className="cl-btn cl-focus" disabled={link.isFetching} onClick={() => void link.refetch()}>
                {link.isFetching ? 'Asking…' : 'Try again'}
              </button>
            </div>
          ) : link.isLoading || !link.data ? (
            <p className="cl-said" role="status" style={{ padding: 14 }}>
              Getting the kept menu…
            </p>
          ) : kind === 'image' ? (
            <>
              <img
                src={link.data.url}
                alt="The kept menu, as it was read"
                onError={fileFailed}
                style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain' }}
              />
              <FullSize url={link.data.url} />
            </>
          ) : kind === 'pdf' ? (
            <>
              {/* Keyed by its address: a fragment change alone does not move every PDF viewer. */}
              <iframe key={atPage(link.data.url, framePage)} title="The kept menu, as it was read" src={atPage(link.data.url, framePage)} onError={fileFailed} style={{ display: 'block', width: '100%', height: '100%', border: 0 }} />
              <FullSize url={link.data.url} />
            </>
          ) : (
            <p className="cl-said" style={{ padding: 14 }} data-testid="menu-source-unshown">
              This file is a sheet, and a sheet cannot be shown here. Open it from Menus kept below.
            </p>
          )}
        </div>
  );
  return (
    <div data-testid="menu-source-pane" style={{ marginTop: 12 }}>
      <button
        type="button"
        className="cl-btn cl-focus"
        aria-expanded={open}
        aria-controls="menu-source-view"
        onClick={onToggle}
      >
        {fold ? <span className="mdv-rsrc__chev" aria-hidden /> : null}
        {open ? 'Hide the kept menu' : 'Show the kept menu with the lines'}
      </button>
      {fold ? (
        <div className="mdv-rsrc__fold" data-open={open}>
          <div className="mdv-rsrc__fold-in">{shown ? region : null}</div>
        </div>
      ) : open ? (
        region
      ) : null}
    </div>
  );
}

/** The file on its own page, for a read that needs more room than the pane holds. */
function FullSize({ url }: { url: string }) {
  return (
    <a
      className="cl-btn cl-focus"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      style={{ position: 'absolute', top: 8, right: 8, background: 'var(--paper)' }}
    >
      Open full size
    </a>
  );
}
