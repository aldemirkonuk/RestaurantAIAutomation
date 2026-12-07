/**
 * Connections › the till › "Import a day's sales" (r113 invoices-r113-6, moved
 * here in r114 invoices-r114-1).
 *
 * It first landed in Settings › POS, but `connections` is a LIVE page
 * (useMudavymDesign.ts LIVE_PAGES), so Settings no longer renders the POS
 * section and `?tab=pos` redirects to `/connections#till`. A row there could
 * not be reached. It lives under the till register now, its one home.
 *
 * Owner or manager only: the page mounts it behind `isManager && restaurantId`,
 * and the gateway refuses anyone else. The import draws stock like a till check
 * and writes each line's cost at sale, so the row says so before the file is
 * chosen. The status line is a plain text swap: no motion under any setting
 * (ADR 0112).
 *
 * No react-query here, for the reason `HouseServerControls` gives: a panel with
 * `useQueryClient` cannot be rendered by a test that mocks the page hook. After
 * a day is taken, `onImported` re-reads the till register so "checks" in its
 * last-30-days line counts the new day.
 */

import { useState } from 'react';
import { apiClient, getErrorMessage } from '../../../services/api/client';

/** What `POST /pos-hub/import/:rid/day` answers when it took the day. */
export interface DayImportAnswer {
  said: string;
  zeroRows: number;
}

async function readText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(r.error ?? new Error('the file could not be read'));
    r.readAsText(file);
  });
}

/** The status line after a day was taken: the server's words, then the rows of 0 once. */
export function dayImportLine(a: DayImportAnswer): string {
  const zero = a.zeroRows > 0 ? ` · ${a.zeroRows} ${a.zeroRows === 1 ? 'row' : 'rows'} with a count of 0 left out` : '';
  return `${a.said}${zero}`;
}

const text = { fontSize: 13, lineHeight: 1.55, color: 'var(--ink-2)', margin: '4px 0 0' } as const;

export function DayImportRow({ restaurantId, onImported }: { restaurantId: string; onImported?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState('');

  const choose = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true);
    setLine('Reading the file…');
    try {
      const csv = await readText(file);
      const { data } = await apiClient.post<DayImportAnswer>(`/pos-hub/import/${restaurantId}/day`, { csv });
      setLine(dayImportLine(data));
      onImported?.();
    } catch (e) {
      setLine(getErrorMessage(e));
    } finally {
      setBusy(false);
      input.value = '';
    }
  };

  return (
    <div data-testid="day-import" style={{ borderTop: '1px solid var(--paper-2)', padding: '14px 0', margin: '0 0 8px' }}>
      <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-1)', margin: 0 }}>Import a day&rsquo;s sales</p>
      <p style={text}>
        The till&rsquo;s item-sales export (.csv). Each day in it becomes one closed check that draws stock like a till
        check and records what each line cost at sale. A day that already has the till&rsquo;s own checks is refused.
      </p>
      <input
        type="file"
        accept=".csv,text/csv"
        aria-label="Import a day's sales"
        disabled={busy}
        onChange={(e) => void choose(e.currentTarget)}
        style={{ minHeight: 44, maxWidth: '100%', marginTop: 8, fontSize: 13 }}
      />
      <p aria-live="polite" data-testid="day-import-status" style={{ ...text, color: 'var(--ink-3)' }}>{line}</p>
    </div>
  );
}
