/**
 * "See it as guests will" for a kept menu that is not current yet (r115
 * menu-g2). /menu/preview/:menuId opens in a NEW tab from the review and from a
 * kept row, so the review's own state stays where it was. It reads the
 * signed-in route GET /menu-versions/:menuId/guest-preview and draws it with
 * the guest's own sheet (GuestSheet), so what is seen here is what a diner
 * will read. A sticky note says it is a preview, and the foot never says
 * "current". No motion added (the guest register).
 *
 * Outside the guest closure: this file uses the signed-in api client, and the
 * light guest entry (guest-main.tsx) never imports it (vite.guest.test.ts).
 */
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { getMenuGuestPreview } from '../../../services/api/menus';
import { GuestSheet } from './MenuGuestView';

export const PREVIEW_NOTE = 'A preview: guests still see the current menu until this one is made current.';

/** The preview's foot: whose menu, and that it is not on the guest link yet. Never "current". */
export function previewFoot(house: string | null): string {
  return `Menu of ${house ?? 'this house'}. A preview of a kept menu, not on the guest link yet.`;
}

function failureWords(err: unknown): string {
  const e = err as { response?: { status?: number; data?: { message?: unknown } }; message?: string };
  if (e?.response?.status === 404) return 'This house has no menu by that id.';
  const said = typeof e?.response?.data?.message === 'string' ? e.response.data.message : e?.message;
  return `The preview could not be made just now${said ? ` (${said})` : ''}. Try again in a moment.`;
}

export default function MenuGuestPreview() {
  const { menuId = '' } = useParams<{ menuId: string }>();
  const [chosen, setChosen] = useState<string[]>([]);
  const q = useQuery({ queryKey: ['menu', 'guest-preview', menuId], queryFn: () => getMenuGuestPreview(menuId), retry: false });
  return (
    <main className="mdv-menu-print-page" data-testid="menu-guest-preview">
      {q.isLoading ? (
        <p role="status" className="cl-said">
          Getting the preview…
        </p>
      ) : q.isError || !q.data ? (
        <p role="alert" className="cl-said" data-testid="menu-guest-preview-failed">
          {failureWords(q.error)}
        </p>
      ) : q.data.sections.every((s) => s.lines.length === 0) ? (
        <>
          <p role="note" className="cl-said" data-testid="menu-guest-note">
            {PREVIEW_NOTE}
          </p>
          <p className="cl-said" data-testid="menu-guest-preview-empty">
            This menu has no lines to show.
          </p>
        </>
      ) : (
        <GuestSheet menu={q.data} chosen={chosen} onChoose={setChosen} note={PREVIEW_NOTE} foot={previewFoot(q.data.house.name)} />
      )}
    </main>
  );
}
