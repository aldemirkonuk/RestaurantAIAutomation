/**
 * The menus a house has read and kept (ADR 0193, menu versions).
 *
 * THE FOUNDER, 2026-09-21 (answer 7, the gist of his words, relayed): newest
 * scan wins; an optional cadence tag (weekly / monthly / quarterly / yearly /
 * none) and an optional date (a day, or just a month); keep ALL menu
 * extractions (the source and the extracted lines) accessible over time; a
 * "current menu" and the "last one used"; after a photo and an extraction the
 * person chooses whether it becomes the current menu or not; either way it is
 * kept.
 *
 * WHAT THIS READS AND WRITES (all real, all house-scoped by the token):
 *   GET  /menu-versions                       every kept menu, current, last used
 *   GET  /menu-versions/:id/source            a five-minute link to the source
 *   GET  /menu-versions/:id/plan              what choosing it would do (round 3)
 *   POST /menu-versions/:id/make-current      owner or manager only, naming the plan
 *   POST /menus/import                        read a new menu, kept as a draft
 *
 * Choosing the current menu is offered to owners and managers; the gateway
 * refuses anyone else regardless of this page. Since ADR 0193 round 3 the
 * choice goes through the plan (`MenuPlan.tsx`): what it would change, with a
 * Keep switch on each price (the founder, 2026-09-21: "add a section to that
 * where you can lock price"), then "Make it current".
 */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  MENU_CADENCES,
  getMenuSourceUrl,
  getMenuPlan,
  importMenu,
  importMenuFromUrl,
  listMenuVersions,
  readLinkAgain,
  removeFailedRead,
  restoreFailedRead,
  readWarningSentence,
  type MakeCurrentResult,
  type MenuCadence,
  type MenuImportResult,
  type MenuReadProgress,
  readMenuStatus,
  readProgressOf,
  type MenuReadWarning,
  type MenuVersion,
  // Integration 2026-11-27: #2508 dropped this import (its setQueryData was its only use); DueSentence (r104) still names it.
  type MenuVersions as MenuVersionsReply,
  type PlanLine,
} from '../../../services/api/menus';
import { oneNounFor, type KindNoun } from './menu-line-kind';
import { Collapse } from '@/components/mudavym/Collapse';
import { Why } from '@/components/mudavym/Why';
import { useAuthStore } from '../../../stores';
import { MenuPlan } from './MenuPlan';
import { checkLinesFromPlan, menuReadChecks, showLineById, type CheckLine } from './menu-read-checks';
import { MenuReplaceSections, offersReplace } from './MenuReplaceSections';
import { formatMoney } from '../../../lib/currency';
import { useHouseCurrencyCode } from '../../../hooks/queries/useHouseCurrencyCode';
import { MenuReviewScreen } from '../../../components/onboarding/MenuReviewScreen';
import { DropZone, pagesReadWords } from '../../../components/mudavym/DropZone';
import { MenuSheetButton } from './MenuSheetButton';
import { MenuLinkRead } from './MenuLinkRead';
import { MenuRereadPages, hasMissedPages } from './MenuRereadPages';
import { deviceClockNote, houseDay, houseMoment } from './menu-clock';
import { versionsPollMs } from './menu-read-poll';
import { isPhoto, pagesProblem, photoToJpegBase64, photosToPages, type PageTurn } from '../../../lib/menuPhotos';
import './menu-settle.css';
import './menu-page.css';
import { MenuReadNotes } from '../../../components/onboarding/MenuReadNotes';

const EM = '—';

/** The gateway's own words for a refusal, never a bare status. */
export function reasonOf(err: unknown): string {
  const e = err as { response?: { status?: number; data?: { message?: unknown } }; message?: string };
  if (e?.response?.status === 403) return 'only an owner or a manager can choose the current menu';
  const m = e?.response?.data?.message;
  if (typeof m === 'string' && m) return m;
  if (Array.isArray(m) && m.length) return String(m[0]);
  // The transport's own words ("Network Error") say nothing to a person: the
  // request never got an answer, so say that.
  const sent = err as { code?: unknown; response?: unknown };
  if (sent?.code === 'ERR_NETWORK' && !sent.response) return 'Mudavym could not be reached just now.';
  if (sent?.code === 'ECONNABORTED' && !sent.response) {
    return 'Mudavym did not answer in time.';
  }
  return e?.message || 'no reason was given';
}

/** A request that got no answer in time (only the read form says the menu may be kept). */
function timedOut(err: unknown): boolean {
  const e = err as { code?: unknown; response?: unknown };
  return e?.code === 'ECONNABORTED' && !e.response;
}

/** The warnings a refused read carried in its body, if any. */
function warningsOf(err: unknown): MenuReadWarning[] {
  const w = (err as { response?: { data?: { warnings?: unknown } } })?.response?.data?.warnings;
  return Array.isArray(w) ? (w as MenuReadWarning[]) : [];
}

/** One plain sentence per part of the file that was not read (ADR 0213 #17). */
export function ReadWarnings({ warnings, testId }: { warnings: MenuReadWarning[] | null | undefined; testId: string }) {
  if (!warnings?.length) return null;
  return (
    <ul data-testid={testId} style={{ margin: '6px 0 0', paddingLeft: 18 }}>
      {warnings.map((w, i) => (
        <li key={i} className="cl-said">
          {readWarningSentence(w)}
        </li>
      ))}
    </ul>
  );
}

/**
 * The calendar day of a moment, on the house's clock (menu-clock.ts; the
 * device's when the house has no zone). Not the UTC day: a menu read at 22:05
 * in Detroit is that evening's menu, not tomorrow's.
 */
function day(iso: string | null, zone?: string | null): string {
  if (!iso) return EM;
  return houseDay(iso, zone) ?? iso.slice(0, 10);
}

/**
 * The day and the minute, so two menus read the same day are told apart; with
 * `second`, the second too, for two read in the same minute.
 */
function moment(iso: string, second = false, zone?: string | null): string {
  return houseMoment(iso, zone, second) ?? iso.slice(0, second ? 19 : 16).replace('T', ' ');
}

/**
 * Why a menu's file was not kept, without the gateway's older lead-in: rows
 * stored before 2026-11-11 say "the source file was not kept: ..." themselves,
 * and the page says it again.
 */
function keepFailure(failure: string): string {
  return failure.replace(/^the source file was not kept:\s*/i, '');
}

/**
 * How a kept menu is named in a sentence: its own date if it has one, else when
 * it was read. `sharp` names it more closely, for when another kept menu has the
 * same name: a read moment to the second, a dated menu with when it was read,
 * and a menu from before reads were dated with when it was kept.
 */
export function versionLabel(v: MenuVersion, sharp = false, zone?: string | null): string {
  const read = v.extractedAt ? moment(v.extractedAt, sharp, zone) : null;
  const date = v.menuDate
    ? `${v.menuDatePrecision === 'month' ? `the ${v.menuDate} menu` : `the menu for ${v.menuDate}`}${sharp && read ? `, read ${read}` : ''}`
    : read
      ? `the menu read ${read}`
      : `a menu read before menus were kept${sharp && v.createdAt ? ` (kept ${moment(v.createdAt, true, zone)})` : ''}`;
  return v.cadence && v.cadence !== 'none' ? `${date} (${v.cadence})` : date;
}

/**
 * A name for every kept menu that no other kept menu shares (menu walk
 * 2026-11-11: two reads in the same minute had the same name, and "Make the
 * menu read 2026-11-11 22:05 current" could mean either). A name is said as
 * plainly as it can be: the minute when that is enough, then the second (or,
 * for a dated menu, when it was read); two still alike -- the same second --
 * are counted in the order they were read, "(1 of 2)", "(2 of 2)".
 */
export function versionLabels(versions: MenuVersion[], zone?: string | null): Map<string, string> {
  const out = new Map<string, string>();
  const groups = (vs: MenuVersion[], name: (v: MenuVersion) => string) => {
    const by = new Map<string, MenuVersion[]>();
    for (const v of vs) by.set(name(v), [...(by.get(name(v)) ?? []), v]);
    return by;
  };
  const when = (v: MenuVersion) => v.extractedAt ?? v.createdAt ?? '';
  for (const [plain, alike] of groups(versions, (v) => versionLabel(v, false, zone))) {
    if (alike.length === 1) {
      out.set(alike[0].menuId, plain);
      continue;
    }
    for (const [close, still] of groups(alike, (v) => versionLabel(v, true, zone))) {
      if (still.length === 1) {
        out.set(still[0].menuId, close);
        continue;
      }
      const ordered = [...still].sort((a, b) => when(a).localeCompare(when(b)) || a.menuId.localeCompare(b.menuId));
      ordered.forEach((v, i) => out.set(v.menuId, `${close} (${i + 1} of ${ordered.length})`));
    }
  }
  return out;
}

/** What one kept menu's source is, in words. */
export function sourceWords(v: MenuVersion): string {
  // A member who may not open the file (ADR 0358 D2) is still told it was kept.
  if (v.source.kept) return v.source.mime === 'application/pdf' ? 'PDF kept' : v.source.mime?.startsWith('image/') ? 'photo kept' : 'file kept';
  if (v.source.failure) return `file not kept: ${keepFailure(v.source.failure)}`;
  if (v.menuId === READING_NOW) return 'sending the file';
  if (v.sourceMethod === 'manual') return 'typed in, no file';
  return 'read before menus were kept, no file';
}

/**
 * The words for each line outcome the gateway reports. A key the page does
 * not know is still printed (ADR 0193 round 3, L15): an outcome the page
 * drops is a price change -- or a hold -- nobody hears about.
 */
const OUTCOME_WORDS: Record<string, (n: number, noun: KindNoun) => string> = {
  // Counted by line, as the gateway tallies priceSync: one wine can carry a
  // bottle and a glass price. Every count names its unit, and the plan counts
  // the same lines in the same words (MenuPlan.tsx `lineOutcome`), named by
  // menu-line-kind `oneNounFor`.
  changed: (n, k) => `${n} ${k[n === 1 ? 0 : 1]} priced from this menu`,
  unchanged: (n, k) => `${n} ${k[n === 1 ? 0 : 1]} already at the menu's price`,
  stale: (n, k) => `${n} ${k[n === 1 ? 0 : 1]} kept a price someone set after this menu was chosen`,
  locked: (n, k) => `${n} ${k[n === 1 ? 0 : 1]} at ${n === 1 ? 'its' : 'their'} locked price`,
  no_price: (n) => `${n} line${n === 1 ? '' : 's'} with no price on the menu`,
  not_linked: (n, k) =>
    `${n} line${n === 1 ? '' : 's'} not matched to ${k[0] === 'line' ? "anything on the house's list" : `a ${k[0]}`}, so no price`,
  // The page's own words for a dish (MenuNext "From the kitchen": on the menu, and carried nowhere).
  kitchen_line: (n) => `${n} kitchen line${n === 1 ? '' : 's'}, on the menu and carried nowhere`,
  failed: () => '',
};

/**
 * What making a menu current did, in one sentence -- every outcome it was told,
 * and every lock by name. `name` is the menu's name in the list; given, the
 * sentence says which menu it is about (menu walk 2026-11-12: a choice made
 * from the list was said as "This is now the current menu" with no name).
 */
export function makeCurrentSentence(r: MakeCurrentResult, name?: string, lines?: PlanLine[], currency: string | null = null): string {
  if (r.outcome === 'already_current' && r.lines === 0) return 'That menu was already the current one. Nothing changed.';
  const held = r.held?.length
    ? ` Held by a lock, not changed: ${r.held
        .map((h) => `${h.name} (${h.kind}${h.lockedPrice === null ? '' : `, locked at ${formatMoney(h.lockedPrice, currency)}`})`)
        .join('; ')}.`
    : '';
  const returned = r.returned?.length
    ? ` Back on the menu with its lock still holding: ${r.returned.map((x) => x.name).join('; ')}.`
    : '';
  // The count can arrive without the names (priceSync.failed), and is still said.
  const failedCount = Math.max(r.failed.length, r.priceSync.failed ?? 0);
  const failed = failedCount > 0
    ? ` ${failedCount} could not be priced${r.failed.length ? `: ${r.failed.map((f) => `${f.name} (${f.error})`).join('; ')}` : ''}.`
    : '';
  // A carry that was cut off is finished by choosing the menu again (r102 menu-func-2).
  if (r.outcome === 'already_current') {
    // Only a line the house's price took is "carried": one set by hand after the read or held by a lock stays (r102 walk).
    const carried = r.priceSync.changed ?? 0;
    const kept = (r.priceSync.stale ?? 0) + (r.priceSync.locked ?? 0);
    const said = carried > 0 ? `${carried} line${carried === 1 ? '' : 's'} had not reached the house's prices and ${carried === 1 ? 'was' : 'were'} carried now.` : 'No line was carried.';
    const left = kept > 0 ? ` ${kept} line${kept === 1 ? '' : 's'} kept ${kept === 1 ? 'its' : 'their'} price, set by hand after this menu was chosen or held by a lock.` : '';
    // A carry that cut off again says what it could not do, in the words the made-current sentence uses (r103 review).
    const open = [
      ...(['no_price', 'not_linked'] as const).filter((k) => (r.priceSync[k] ?? 0) > 0).map((k) => OUTCOME_WORDS[k](r.priceSync[k], oneNounFor(lines))),
      ...(r.flagged > 0 ? [`${r.flagged} flagged for a blank price`] : []),
    ];
    const still = open.length ? ` Also: ${open.join(', ')}.` : '';
    return `That menu was already the current one. ${said}${left}${failed}${held}${returned}${still}`;
  }
  const noun = oneNounFor(lines);
  const parts = [`${r.lines} line${r.lines === 1 ? '' : 's'}`];
  const keys = Object.keys(r.priceSync);
  if (!keys.includes('changed')) parts.push(OUTCOME_WORDS.changed(0, noun));
  for (const k of ['changed', 'unchanged', 'stale', 'locked', 'no_price', 'not_linked', 'kitchen_line']) {
    const n = r.priceSync[k] ?? 0;
    if (n > 0) parts.push(OUTCOME_WORDS[k](n, noun));
  }
  for (const k of keys) {
    if (k in OUTCOME_WORDS) continue;
    const n = r.priceSync[k] ?? 0;
    if (n > 0) parts.push(`${n} ${k.replace(/_/g, ' ')}`);
  }
  // `flagged` counts lines whose menu price was blank: each carries a note
  // (price_flag_note) that says what the house kept and where a manager
  // changes it. Onboarding walk 2026-11-12: "flagged" was never explained.
  if (r.flagged > 0)
    parts.push(
      `${r.flagged} line${r.flagged === 1 ? '' : 's'} with a blank price, noted on the line so a manager can set ${r.flagged === 1 ? 'it' : 'them'} on Inventory`,
    );
  const who = name ? `${name.charAt(0).toUpperCase()}${name.slice(1)} is` : 'This is';
  return `${who} now the current menu: ${parts.join(', ')}.${held}${returned}${failed}`;
}

/** A menu date the gateway accepts: a day or just a month. Empty = none. */
export function readMenuDate(raw: string): { ok: boolean; value: string | undefined; error: string | null } {
  const t = raw.trim();
  if (t === '') return { ok: true, value: undefined, error: null };
  if (/^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/.test(t)) return { ok: true, value: t, error: null };
  return { ok: false, value: undefined, error: 'A date is a day (2026-10-15) or just a month (2026-10).' };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',', 2)[1] ?? '');
    r.onerror = () => reject(r.error ?? new Error('the file could not be read'));
    r.readAsDataURL(file);
  });
}

/** How the chosen files go up: a sheet, one file as it is, or photos joined into one menu. */
export function uploadShapeOf(files: File[]): { kind: 'csv' | 'sheet' | 'file' | 'photos'; problem: string | null } {
  if (files.length === 0) return { kind: 'file', problem: 'Choose a photo, PDF or CSV of the menu first.' };
  const nameOf = (f: File) => f.name.toLowerCase();
  if (files.length === 1) {
    const f = files[0];
    if (nameOf(f).endsWith('.csv') || f.type === 'text/csv') return { kind: 'csv', problem: null };
    if (nameOf(f).endsWith('.xlsx') || nameOf(f).endsWith('.xls')) return { kind: 'sheet', problem: null };
    return { kind: isPhoto(f) ? 'photos' : 'file', problem: null };
  }
  const notPhoto = files.find((f) => !isPhoto(f));
  if (notPhoto) {
    return {
      kind: 'photos',
      problem: `Several files go up together only as photos of one menu; ${notPhoto.name} is not a photo. Send it on its own.`,
    };
  }
  return { kind: 'photos', problem: null };
}

/** The pages of the chosen photos, ready to send. One photo the browser cannot redraw goes as it is. */
async function pagesOf(files: File[], turns: Record<number, PageTurn> = {}): Promise<{ images: string[] } | { imageBase64: string }> {
  if (files.length === 1) {
    try {
      return { imageBase64: await photoToJpegBase64(files[0], undefined, turns[0] ?? 0) };
    } catch {
      return { imageBase64: await fileToBase64(files[0]) };
    }
  }
  const images = await photosToPages(files, turns);
  const problem = pagesProblem(images);
  if (problem) throw new Error(problem);
  return { images };
}

/** The read that goes on without the page (the client stopped waiting, the server did not). */
function stillReading(err: unknown): boolean {
  return (err as { response?: { status?: number } })?.response?.status === 202;
}

export function ReadMenuForm({ canManage, onRead, onReadStart, onReadEnd, onReadDone, onChosen, currentMenuId, zone }: {
  canManage: boolean
  /** The house's zone for the dates it says (menu-clock.ts); the device's clock without one. */
  zone?: string | null
  /**
   * The house's current menu as the host last read it (null: none; left out:
   * the host does not know). When it moves, the read's line follows it, so a
   * read chosen here and then replaced from the list stops saying it is the
   * current menu (browser walk 2026-11-12).
   */
  currentMenuId?: string | null
  /** Told the read's list is stale; with the kept read's id once the server has one (a scan in the background). */
  onRead: (menuId?: string) => void
  /** Told when a new read begins, so a host drops what it offered for the last one. */
  onReadStart?: (about: ReadAbout) => void
  /** Told when the read has settled, whichever way (the list is looked at again by `onRead`). */
  onReadEnd?: () => void
  /** Told the finished read (used by the Scan buttons on /inventory and /cellar). */
  onReadDone?: (r: MenuImportResult) => void
  /** Told once the read was made the current menu (prices and stock lines moved). */
  onChosen?: () => void
}) {
  const queryClient = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  // Quarter turns by page index. A reorder or a removal re-keys them by the file, so a turn stays with its page.
  const [turns, setTurns] = useState<Record<number, PageTurn>>({});
  const holdFiles = (picked: File[], mode: 'replace' | 'add') => {
    if (mode === 'add') {
      setFiles((prev) => [...prev, ...picked]);
      return;
    }
    const rekeyed: Record<number, PageTurn> = {};
    // At any length: a turn set while several were held still holds once one page is left.
    picked.forEach((f, i) => {
      const was = files.indexOf(f);
      if (was >= 0 && turns[was]) rekeyed[i] = turns[was];
    });
    setTurns(rekeyed);
    setFiles(picked);
  };
  const [cadence, setCadence] = useState<MenuCadence | ''>('');
  const [date, setDate] = useState('');
  const [result, setResult] = useState<MenuImportResult | null>(null);
  const keptSource = useKeptMenuSource(result?.menuId ?? null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [replaced, setReplaced] = useState(false);
  const [planning, setPlanning] = useState(false);
  // The lines a read found are looked over, and corrected, before the choice
  // of the current menu (r57 w1 F1): until the review is confirmed or skipped.
  const [reviewed, setReviewed] = useState(false);
  const [details, setDetails] = useState(false);
  const [readingId, setReadingId] = useState<string | null>(null);
  // The pages the server has read of a long file, once it says its count (r113 menu-g6).
  const [readPages, setReadPages] = useState<MenuReadProgress | null>(null);
  // The share of the file the server has received; never goes back (r102 menu-motion-2).
  const [sent, setSent] = useState(0);
  const currency = useHouseCurrencyCode();
  const dateRead = readMenuDate(date);
  const shape = uploadShapeOf(files);
  // The optional fields stay behind "Add details", and open by themselves when
  // the date typed there needs a word.
  const detailsOpen = details || !dateRead.ok;

  const read = useMutation({
    mutationFn: async ({ again, link }: { again: boolean; link?: string }) => {
      if (link) {
        // r111 menu-r111-6: a link is read by the gateway (POST /menus/import-url); labels are a file's.
        setReadingId(null);
        setReadPages(null);
        return importMenuFromUrl(link, {
          onReading: (menuId: string) => { setReadingId(menuId); onRead(); },
          onReadProgress: (p: MenuReadProgress | null) => setReadPages(p),
        });
      }
      if (shape.problem) throw new Error(shape.problem);
      setReadingId(null);
      setReadPages(null);
      setSent(0);
      const labels = {
        onUploadProgress: (share: number | null) => {
          if (share !== null) setSent((prev) => Math.max(prev, share));
        },
        ...(cadence ? { cadence } : {}),
        ...(dateRead.value ? { menuDate: dateRead.value } : {}),
        ...(again ? { readAgain: true } : {}),
        onReading: (menuId: string) => {
          setReadingId(menuId);
          // The kept version shows in the list at once, as "being read".
          onRead(menuId);
        },
        onReadProgress: (p: MenuReadProgress | null) => setReadPages(p),
      };
      if (shape.kind === 'csv') return importMenu('csv', { csvContent: await files[0].text() }, labels);
      if (shape.kind === 'sheet') return importMenu('csv', { fileBase64: await fileToBase64(files[0]) }, labels);
      if (shape.kind === 'file') return importMenu('scan', { imageBase64: await fileToBase64(files[0]) }, labels);
      return importMenu('scan', await pagesOf(files, turns), labels);
    },
    onMutate: () =>
      onReadStart?.({
        ...(cadence ? { cadence } : {}),
        ...(dateRead.value ? { menuDate: dateRead.value } : {}),
        method: shape.kind === 'csv' || shape.kind === 'sheet' ? 'csv' : 'scan',
      }),
    onSuccess: (r) => {
      setResult(r);
      setReplaced(false);
      setChosen(null);
      setPlanning(false);
      setReviewed(false);
      setReadingId(null);
      setReadPages(null);
      onRead();
      onReadDone?.(r);
    },
    onError: () => onRead(),
    onSettled: () => onReadEnd?.(),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!dateRead.ok) return;
    setResult(null);
    read.mutate({ again: false });
  };

  useEffect(() => {
    if (currentMenuId === undefined) return;
    if (!result) return;
    const now = currentMenuId === result.menuId;
    const was = result.current === true;
    if (was === now) return;
    // Once current and now replaced, "no price has changed" is no longer true.
    setReplaced(was && !now);
    setResult({ ...result, current: now });
    // A sentence about an earlier choice no longer describes the house.
    setChosen((said) => (said && currentMenuId !== result?.menuId ? null : said));
  }, [currentMenuId]); // eslint-disable-line react-hooks/exhaustive-deps

  const viaLink = read.isPending && Boolean(read.variables?.link);
  const readLink = (link: string) => {
    setResult(null);
    read.mutate({ again: false, link });
  };

  const isCurrent = result?.current === true;
  const reviewing = result !== null && !reviewed && !isCurrent && !result.reopened && result.items.length > 0 && chosen === null;

  return (
    <div id="menu-read-drop" className="menu-readbox" data-testid="menu-read-form">
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'stretch' }}>
        <DropZone
          files={files}
          onFiles={holdFiles}
          onClear={() => {
            setFiles([]);
            setTurns({});
          }}
          turns={turns}
          onTurn={(i, t) => setTurns((prev) => ({ ...prev, [i]: t }))}
          reading={read.isPending && !viaLink}
          // `kept` only once the server answers a background scan (onReading); a sheet or CSV, or a scan whose bytes are all
          // sent, is being read, not sent (r103 review: it sat on a full "Sending" bar for the whole server-side read).
          stage={readingId ? 'kept' : sent >= 1 ? 'reading' : 'sending'}
          sent={sent}
          pages={readPages ? { done: readPages.pagesDone, total: readPages.pagesTotal } : null}
          accept="image/*,application/pdf,.csv,.xlsx,.xls"
          multiple
          inputLabel="Menu to read"
          // r115 menu-r115-g4: a screenshot or a copied page can be pasted while the form waits for a file.
          pasteTarget={read.isPending ? undefined : 'document'}
        />
        <div>
          <button
            type="button"
            className="mdv-link mdv-touch"
            aria-expanded={detailsOpen}
            aria-controls="menu-read-details"
            onClick={() => setDetails((o) => !o)}
          >
            Add details
          </button>
          <div id="menu-read-details" className="mdv-drop__details" data-open={detailsOpen ? 'true' : 'false'}>
            <div className="mdv-drop__detailsinner">
              {canManage ? (
                <p className="cl-said" style={{ margin: 0 }}>
                  <MenuSheetButton kind="sample" label="Sample sheet" filename="menu-sample.csv" testId="menu-sample" />
                </p>
              ) : null}
              <label className="cl-said" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                How often it changes (optional)
                <select aria-label="How often it changes" value={cadence} onChange={(e) => setCadence(e.target.value as MenuCadence | '')}>
                  <option value="">Not tagged</option>
                  {MENU_CADENCES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="cl-said" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                Date (optional: a day or a month)
                <input className="mdv-touch-field" aria-label="Menu date" placeholder="2026-10 or 2026-10-15" value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
            </div>
          </div>
        </div>
        <button type="submit" className="cl-btn cl-focus cl-ink mdv-read__go" data-main="true" data-held={files.length > 0 ? 'true' : 'false'} disabled={read.isPending || files.length === 0 || !dateRead.ok || shape.problem !== null}>
          {read.isPending ? 'Reading…' : files.length > 1 ? `Read these ${files.length} pages as one menu` : 'Read this menu'}
        </button>
      </form>
      {canManage ? <MenuLinkRead reading={viaLink} disabled={read.isPending} onRead={readLink} pages={readPages} /> : null}
      {files.length > 0 && shape.problem ? (
        <p role="alert" className="cl-note" data-testid="menu-read-shape">
          {shape.problem}
        </p>
      ) : null}
      {dateRead.error ? (
        <p role="alert" className="cl-note">
          {dateRead.error}
        </p>
      ) : null}
      {/* r112 menu-r112-7: the read's said line (reading / still reading / not read) comes into a held
          room, so saying it never moves what is below (link box CLS 0.039 on a click). */}
      <div data-testid="menu-read-said-room" style={{ minHeight: 44 }}>
      {read.isPending && readingId && !viaLink ? (
        <p role="status" className="cl-said" style={{ marginTop: 8 }} data-testid="menu-read-reading">
          {readPages ? `${pagesReadWords(readPages.pagesDone, readPages.pagesTotal)}. ` : null}
          The file is kept and the server is reading it. A long menu can take a few minutes; you can leave this page,
          and the read shows in the list below when it is done.
        </p>
      ) : null}
      {read.isError && stillReading(read.error) ? (
        <p role="status" className="cl-said" style={{ marginTop: 8 }} data-testid="menu-read-still">
          {reasonOf(read.error)}
        </p>
      ) : read.isError ? (
        <p role="alert" className="cl-said" style={{ marginTop: 8 }} data-testid="menu-read-error">
          The menu was not read: {reasonOf(read.error).replace(/\.$/, '')}.
          {timedOut(read.error) ? ' The menu may have been kept: look in Menus kept before you send it again.' : ''}
        </p>
      ) : null}
      </div>
      {read.isError && !stillReading(read.error) ? <ReadWarnings warnings={warningsOf(read.error)} testId="menu-read-error-warnings" /> : null}
      {result ? (
        <div style={{ marginTop: 10 }} data-testid="menu-read-result">
          <p className="cl-said">
            {result.reopened
              ? `This exact file was already read${result.reopened.readAt ? ` on ${day(result.reopened.readAt, zone)}` : ''}; this is that read, and nothing was read again. It found ${result.itemsExtracted} line${result.itemsExtracted === 1 ? '' : 's'}. `
              : `Read ${result.itemsExtracted} line${result.itemsExtracted === 1 ? '' : 's'}${result.pages && result.pages > 1 ? ` from ${result.pages} pages` : ''} and kept this menu. `}
            {result.source && !result.source.kept
              ? `Its file was not kept: ${result.source.failure ? keepFailure(result.source.failure) : 'no reason given'}. `
              : ''}
            {isCurrent
              ? 'It is the current menu.'
              : replaced
                ? 'It is no longer the current menu: another was chosen.'
                : 'It is not the current menu, and no price has changed.'}
          </p>
          <ReadWarnings warnings={result.warnings} testId="menu-read-warnings" />
          <MenuReadNotes notes={result.notes} className="cl-note" />
          {result.reopened && !read.variables?.link ? (
            <button
              type="button"
              className="cl-btn cl-focus"
              style={{ marginTop: 8 }}
              disabled={read.isPending}
              onClick={() => {
                setResult(null);
                read.mutate({ again: true });
              }}
            >
              Read it again
            </button>
          ) : null}
          {reviewing ? (
            <MenuReviewScreen
              embedded
              result={result}
              canChoose={canManage}
              source={canManage && keptSource?.kept ? { menuId: result.menuId, mime: keptSource.mime } : null}
              onSkip={() => setReviewed(true)}
              onConfirm={(madeCurrent) => {
                setReviewed(true);
                if (!canManage) return;
                if (madeCurrent) {
                  setChosen('This is now the current menu.');
                  setResult((cur) => (cur && cur.menuId === result.menuId ? { ...cur, current: true } : cur));
                  void queryClient.invalidateQueries({ queryKey: ['menu'] });
                  onRead();
                  onChosen?.();
                } else {
                  setChosen('Kept, not current. It stays in the list below.');
                }
              }}
            />
          ) : isCurrent ? null : canManage ? (
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button
                type="button"
                className="cl-btn cl-ink cl-focus"
                disabled={planning || chosen !== null}
                onClick={() => setPlanning(true)}
              >
                Make this the current menu
              </button>
              <button type="button" className="cl-btn cl-focus" disabled={chosen !== null} onClick={() => { setPlanning(false); setChosen('Kept, not current. It stays in the list below.'); }}>
                Keep it, not current
              </button>
            </div>
          ) : (
            <p className="cl-note">An owner or a manager chooses whether it becomes the current menu. It is kept either way.</p>
          )}
          {/* r111 menu-g4: replace chosen sections of the current menu from this read, as a new draft. */}
          {offersReplace({ canManage, currentMenuId, isCurrent, reviewing, planning, lines: result.items.length }) ? (
            <MenuReplaceSections key={result.menuId} readMenuId={result.menuId} readLines={result.items} />
          ) : null}
          {planning && chosen === null ? (
            <>
            <PlanChecks menuId={result.menuId} />
            <MenuPlan
              menuId={result.menuId}
              canManage={canManage}
              onCancel={() => setPlanning(false)}
              onDone={(r, lines) => {
                setPlanning(false);
                setChosen(makeCurrentSentence(r, undefined, lines, currency));
                // The read's own line said "not the current menu" and offered the
                // choice again under "This is now the current menu" (browser walk
                // 2026-11-12). Once it is chosen, the read says so.
                setResult((cur) => (cur && cur.menuId === r.menuId ? { ...cur, current: true } : cur));
                void queryClient.invalidateQueries({ queryKey: ['menu'] });
                onRead();
                onChosen?.();
              }}
            />
            </>
          ) : null}
          {chosen ? (
            <p role="status" className="cl-said mdv-settle" style={{ marginTop: 8 }} data-testid="menu-choice-said">
              {chosen}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * "Worth a second look" (r108 menu-g12): a static list, in words, of what on a
 * read looks odd. It never changes a value. Each item jumps to its line at
 * once (no glide) and focuses it.
 */
export function MenuReadChecks({ lines, onShow, folded = false, testId = 'menu-read-checks' }: {
  folded?: boolean;
  lines: CheckLine[];
  onShow: (lineId: string) => void;
  testId?: string;
}) {
  const currency = useHouseCurrencyCode();
  const found = menuReadChecks(lines, currency);
  if (found.length === 0) return null;
  const list = (
    <ul>
      {found.map((f) => (
        <li key={`${f.kind}:${f.lineId}`} data-testid="menu-read-check">
          <span>{f.words}</span>
          <button type="button" className="cl-btn cl-focus" onClick={() => onShow(f.lineId)}>
            Show the line
          </button>
        </li>
      ))}
    </ul>
  );
  return (
    <section className="menu-checks" aria-label="Worth a second look" data-testid={testId}>
      {folded ? (
        <details className="menu-fold">
          <summary className="cl-focus">
            <span>
              Worth a second look <span className="menu-count">{found.length}</span>
            </span>
          </summary>
          <p>Nothing here has been changed.</p>
          {list}
        </details>
      ) : (
        <>
          <p className="menu-line__title">Worth a second look. Nothing here has been changed.</p>
          {list}
        </>
      )}
    </section>
  );
}

/** The checks over a kept menu's plan, above that plan; shares the plan's own query. */
function PlanChecks({ menuId }: { menuId: string }) {
  const q = useQuery({ queryKey: ['menu', 'plan', menuId], queryFn: () => getMenuPlan(menuId) });
  if (!q.data) return null;
  return <MenuReadChecks folded lines={checkLinesFromPlan(q.data.lines)} onShow={(id) => showLineById(`plan-line-${id}`)} />;
}

function VersionRow({ v, label, canManage, lastUsedId, planning, onPlan, onRemoved, onStale, zone }: {
  v: MenuVersion
  zone: string | null
  /** Its name among the house's kept menus (versionLabels): no two alike. */
  label: string
  canManage: boolean
  lastUsedId: string | null
  planning: boolean
  onPlan: (menuId: string) => void
  /** A failed read was taken off the list: read the list again. */
  onRemoved: () => void
  /** The gateway said the read is gone (404) or no longer a failed read (409): the list on screen is stale, read it again. */
  onStale: () => void
}) {
  const [linkError, setLinkError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkSaid, setCheckSaid] = useState<string | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  // r114 menu-g1: the page this menu was read from, fetched again by the gateway. The same text reopens the
  // earlier read (nothing kept, nothing billed); a changed page is a new draft that shows in this list.
  const checkAgain = async () => {
    setCheckSaid(null);
    setCheckError(null);
    setChecking(true);
    try {
      const r = await readLinkAgain(v.menuId);
      if (r.reopened) {
        setCheckSaid(
          r.reopened.readAt
            ? `The page reads the same as when it was read on ${day(r.reopened.readAt, zone)}. Nothing new was kept.`
            : 'The page reads the same as when it was last read. Nothing new was kept.',
        );
      } else {
        setCheckSaid('The page has changed. It is being read as a new draft, which shows in this list when it is done.');
        onStale();
      }
    } catch (err) {
      setCheckError(reasonOf(err));
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 404) onStale();
    } finally {
      setChecking(false);
    }
  };
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const remove = async () => {
    setRemoveError(null);
    setRemoving(true);
    try {
      await removeFailedRead(v.menuId);
      onRemoved();
    } catch (err) {
      setRemoveError(reasonOf(err));
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 404 || status === 409) onStale();
    } finally {
      setRemoving(false);
    }
  };
  // The tab opens on the click itself and is pointed at the file once the link is had:
  // Safari and iOS refuse a window.open that comes after an await (r106 menu-7, DD-r105-16).
  const openSource = async () => {
    setLinkError(null);
    const tab = window.open('', '_blank');
    if (!tab) {
      setLinkError('Your browser blocked the new tab. Allow pop-ups for this site and open the file again.');
      return;
    }
    tab.opener = null;
    try {
      const { url } = await getMenuSourceUrl(v.menuId);
      tab.location.href = url;
    } catch (err) {
      tab.close();
      setLinkError(reasonOf(err));
    }
  };
  // The current menu's own row says how many prices are still to carry, from the plan read the panel below uses
  // (same key, so it is read once). Nothing is offered when none is left; a failed read says so.
  const left = useQuery({
    queryKey: ['menu', 'plan', v.menuId],
    queryFn: () => getMenuPlan(v.menuId),
    enabled: v.current && canManage,
  });
  const toCarry = v.current && left.data ? left.data.counts.change + left.data.counts.new_wine : 0;
  const readState = v.readState ?? 'done';
  const [open, setOpen] = useState(false);
  const id = useId();
  // A reload, or another device, has no page of its own waiting on the read: the server holds the count, so the row asks (r114 menu-6).
  const pagesQ = useQuery({
    queryKey: ['menu', 'read-pages', v.menuId],
    queryFn: () => readMenuStatus(v.menuId),
    enabled: readState === 'reading' && v.menuId !== READING_NOW,
    refetchInterval: (query) => (query.state.data && query.state.data.state !== 'reading' ? false : 3000),
  });
  const pages = pagesQ.data?.state === 'reading' ? readProgressOf(pagesQ.data.progress) : null;
  // r114: once offered, the re-read stays on the row, so what it did is still said after its warnings go.
  const [rereadKept, setRereadKept] = useState(false);
  if (!rereadKept && canManage && v.status === 'draft' && hasMissedPages(v.readWarnings)) setRereadKept(true);
  const standing = readState === 'reading'
    ? 'being read now'
    : readState === 'failed'
      ? `the read failed: ${v.readFailure ?? 'no reason was given'}`
      : v.current
    ? `current since ${day(v.madeCurrentAt, zone)}${v.madeCurrentBy?.name ? `, chosen by ${v.madeCurrentBy.name}` : ''}`
    : v.status === 'archived'
      ? `${v.menuId === lastUsedId ? 'last one used, ' : ''}used until ${day(v.retiredAt, zone)}`
      : 'kept, never current';
  return (
    <li className="menu-line" data-testid="menu-version-row" data-current={v.current ? 'true' : undefined}>
      <div className="menu-kept">
        <div className="menu-line__name">
          <span className="menu-line__title">{label}</span>
          <span className="menu-line__about">
            <span>{standing}</span>
            {v.menuId === READING_NOW ? `, ${sourceWords(v)}` : ''}
            {v.linesExtracted === null ? '' : `, ${v.linesExtracted} line${v.linesExtracted === 1 ? '' : 's'}`}
          </span>
          {readState === 'reading' && pages ? (
            <span className="menu-line__about" data-testid="menu-version-pages">{pagesReadWords(pages.pagesDone, pages.pagesTotal)}</span>
          ) : null}
          {readState === 'reading' && pagesQ.isError ? (
            <span className="menu-line__about" data-testid="menu-version-pages-failed">The page count could not be read just now.</span>
          ) : null}
          <ReadWarnings warnings={v.readWarnings} testId="menu-version-warnings" />
        </div>
        <div className="menu-acts">
          {canManage && readState === 'done' && (!v.current || toCarry > 0) ? (
            <button
              type="button"
              className="cl-btn cl-focus"
              data-main={v.status === 'draft' && !planning ? 'true' : undefined}
              data-on={planning ? 'true' : 'false'}
              onClick={() => onPlan(v.menuId)}
              aria-label={
                v.current ? `Finish carrying ${toCarry} ${toCarry === 1 ? 'price' : 'prices'} of ${label}` : `Make ${label} current`
              }
            >
              {planning ? 'See below' : v.current ? `Finish carrying ${toCarry} ${toCarry === 1 ? 'price' : 'prices'}` : 'Make current'}
            </button>
          ) : null}
          {readState === 'failed' && canManage ? (
            <button
              type="button"
              className="cl-btn cl-focus"
              disabled={removing}
              onClick={() => void remove()}
              aria-label={`Take ${label} off the list`}
              data-testid="menu-version-remove"
            >
              {removing ? 'Taking off…' : 'Take off the list'}
            </button>
          ) : null}
        </div>
        <button type="button" className="menu-kept__open cl-focus" aria-expanded={open} aria-controls={id} aria-label={`More about ${label}`} onClick={() => setOpen((o) => !o)}>
          <span className="menu-chev" aria-hidden="true" />
        </button>
      </div>
      {removeError ? (
        <p role="alert" className="cl-said" data-testid="menu-version-remove-error">
          {removeError}
        </p>
      ) : null}
      {v.current && canManage && left.isError ? (
        <p role="alert" className="cl-said">
          What is left to carry could not be read ({reasonOf(left.error)}).
        </p>
      ) : null}
      {/* What a re-read did is said even with the row closed again. */}
      {canManage && v.status === 'draft' && readState === 'done' && (rereadKept || hasMissedPages(v.readWarnings)) ? <MenuRereadPages menuId={v.menuId} /> : null}
      <div id={id}>
        <Collapse open={open} unmountWhenClosed>
          <div className="menu-line__more">
            <div className="menu-line__facts">
              {v.extractedBy?.name ? <p>Read by {v.extractedBy.name}.</p> : null}
              {v.source.kept && canManage ? null : <p>{sourceWords(v)}</p>}
            </div>
            <div className="menu-acts">
              {v.source.kept && canManage ? (
                <button type="button" className="cl-btn cl-focus" onClick={() => void openSource()}>
                  Open {v.source.mime === 'application/pdf' ? 'PDF' : v.source.mime?.startsWith('image/') ? 'photo' : 'file'}
                </button>
              ) : null}
              {/* r115 menu-g2: any member may see a kept menu as guests will, in a new tab (the list keeps its state). */}
              {!v.current && readState === 'done' ? (
                <a
                  href={`/menu/preview/${v.menuId}`}
                  target="_blank"
                  rel="noopener"
                  className="cl-btn cl-focus"
                  aria-label={`See ${label} as guests will (opens a new tab)`}
                  data-testid="menu-version-preview"
                >
                  See it as guests will
                </a>
              ) : null}
              {canManage && v.sourceHost && readState !== 'reading' ? (
                <button type="button" className="cl-btn cl-focus" disabled={checking} onClick={() => void checkAgain()} data-testid="menu-version-link-again">
                  {checking ? `Checking ${v.sourceHost}…` : `Check ${v.sourceHost} again`}
                </button>
              ) : null}
            </div>
            {linkError ? (
              <p role="alert" className="cl-said">
                {linkError}
              </p>
            ) : null}
            {checkSaid ? (
              <p role="status" className="cl-said mdv-settle" data-testid="menu-version-link-again-said">
                {checkSaid}
              </p>
            ) : null}
            {checkError ? (
              <p role="alert" className="cl-said" data-testid="menu-version-link-again-error">
                {checkError}
              </p>
            ) : null}
          </div>
        </Collapse>
      </div>
    </li>
  );
}

/** The cause of a failed read of the kept menus: the gateway's `detail`, else what the browser knows. */
export function detailOf(err: unknown): string {
  const d = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof d === 'string' && d ? d : reasonOf(err);
}

/**
 * The kept menus could not be read (ADR 0020: said, never "none kept"). The
 * sentence is plain; the cause folds under "Details" and Retry is a 48 px button
 * (r72, critic round 3, item 10).
 */
function MenusUnread({
  error,
  retrying,
  onRetry,
  retryAbove,
}: {
  error: unknown;
  retrying: boolean;
  onRetry: () => void;
  /** The page's own Retry above already reads these menus again: one Retry on the page, not two (r103 menu-3). */
  retryAbove?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // A dropped connection is said as that (r103 menu-3): the gateway's own words
  // for a refusal are its sentence, never the transport's "Network Error".
  const unreached = (error as { code?: unknown; response?: unknown } | null)?.code === 'ERR_NETWORK' && !(error as { response?: unknown }).response;
  return (
    <div style={{ marginTop: 12 }} data-testid="menu-versions-error">
      <p className="cl-said" role="alert">
        {unreached ? 'The menus could not be read: Mudavym could not be reached just now. Try again.' : 'The menus could not be read just now. Try again.'}
      </p>
      {retryAbove ? null : (
        <button type="button" className="cl-btn mdv-retry" disabled={retrying} onClick={onRetry} data-testid="menu-versions-retry">
          {retrying ? 'Trying again…' : 'Retry'}
        </button>
      )}
      <div className="mdv-fold">
        <button
          type="button"
          className="mdv-link mdv-fold__cue"
          aria-expanded={open}
          aria-controls="menu-versions-error-details"
          data-testid="menu-versions-details-cue"
          onClick={() => setOpen((o) => !o)}
        >
          Details
          <span className="mdv-fold__chev" aria-hidden />
        </button>
        <div id="menu-versions-error-details" className="mdv-fold__body" data-open={open ? 'true' : 'false'}>
          <div className="mdv-fold__inner">
            <p className="cl-note" data-testid="menu-versions-error-detail">
              {detailOf(error)}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The id of the row held for a read that has just been sent. */
export const READING_NOW = 'reading-now';
/** What the form knew when the read was sent, so the held row says what the person typed. */
export interface ReadAbout {
  cadence?: MenuCadence;
  menuDate?: string;
  method: 'scan' | 'csv';
}
function readingNow(about: ReadAbout): MenuVersion {
  const now = new Date().toISOString();
  return {
    menuId: READING_NOW,
    name: null,
    status: 'draft',
    current: false,
    cadence: about.cadence ?? null,
    menuDate: about.menuDate ?? null,
    menuDatePrecision: about.menuDate ? (about.menuDate.length === 7 ? 'month' : 'day') : null,
    sourceMethod: about.method,
    source: { kept: false, mime: null, bytes: null, failure: null },
    linesExtracted: null,
    readState: 'reading',
    readFailure: null,
    extractedAt: null,
    extractedBy: null,
    madeCurrentAt: null,
    madeCurrentBy: null,
    retiredAt: null,
    retiredBy: null,
    createdAt: now,
  };
}

const CADENCE_WORD: Record<string, string> = { weekly: 'weekly', monthly: 'monthly', quarterly: 'every quarter', yearly: 'yearly' };

/** How long ago, in the house's words: days under two weeks, then weeks, months, years. */
export function agoWords(days: number): string {
  if (days < 14) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 730) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
}

/**
 * The reminder to read a newer menu (menu r104 g1): only when the current
 * menu's own cadence says it is due, and only to the people who can choose one.
 */
export function DueSentence({ due, onRead }: { due: MenuVersionsReply['due']; onRead: () => void }) {
  if (!due || due.state === 'ok') return null;
  return (
    <div className="menu-next" role="status" data-testid="menu-due">
      {/* Due and overdue are told apart (DD-r108-17), in the words the due note in the bell uses. */}
      <p className="cl-said">
        This menu was made current {agoWords(due.daysSince)} and you keep it {CADENCE_WORD[due.cadence] ?? due.cadence}, so a
        newer one is {due.state === 'overdue' ? 'overdue' : 'due'}.
      </p>
      <button type="button" className="cl-btn cl-focus" data-testid="menu-due-go" onClick={onRead}>
        Read the new one
      </button>
    </div>
  );
}

/**
 * The loading line's height: its own line plus the 59 px the settled block adds at 375 (perf p1-6).
 * Held only below 600 px wide: at 1440 the settled block is shorter than 82 px of hold, so
 * holding there made the section shrink (CLS 0.019 -> 0.031 measured). The clamp is 82 px
 * under 600 px and 0 above, with no script and no motion.
 */
const SETTLED_ROOM = 'clamp(0px, calc((600px - 100vw) * 1000), 82px)';

/** The kept menus of the active house; the one read the list and the page's header both stand on. */
export function useKeptMenus() {
  // The house is in the key: one house's versions never stand under
  // another's name (MENU-01).
  const house = useAuthStore((s) => s.activeRestaurantId) ?? null;
  const q = useQuery({
    queryKey: ['menu', 'versions', house],
    queryFn: listMenuVersions,
    // A read in the background finishes on the server: look again until none is left reading.
    refetchInterval: (query) => versionsPollMs(query.state.data?.versions),
  });
  return { house, q };
}

/**
 * The name the kept list gives a menu (r104 menu-7, walk F4: the header said
 * "Menu from a spreadsheet, 2026-11" for the menu the list called "the 2026-11
 * menu (monthly)"). `pending` while the list is being read; `name` is null
 * when the list could not say, and the caller then uses what it has.
 */
export function useKeptMenuName(menuId: string | null): { pending: boolean; name: string | null } {
  const { q } = useKeptMenus();
  if (!menuId) return { pending: false, name: null };
  if (q.isLoading) return { pending: true, name: null };
  const versions = q.data?.versions ?? [];
  if (!versions.some((v) => v.menuId === menuId)) return { pending: false, name: null };
  return { pending: false, name: versionLabels(versions, q.data?.timezone ?? null).get(menuId) ?? null };
}

/**
 * The kept source of one menu, for the pane beside the current menu's lines (r107 menu-8):
 * null until the list has been read, and null for a menu with no kept file.
 */
export function useKeptMenuSource(menuId: string | null): { kept: boolean; mime: string | null } | null {
  const { q } = useKeptMenus();
  if (!menuId) return null;
  const v = q.data?.versions.find((x) => x.menuId === menuId);
  return v ? { kept: v.source.kept, mime: v.source.mime } : null;
}

export function MenuVersions({ canManage, retryAbove }: { canManage: boolean; retryAbove?: boolean }) {
  const queryClient = useQueryClient();
  const [said, setSaid] = useState<string | null>(null);
  const [planFor, setPlanFor] = useState<string | null>(null);
  // A failed read taken off the list leaves no row to say so: this sentence stands in its
  // place for four seconds (a timer, no motion), then is gone. The file is kept.
  // Keyed by the removal, not a boolean: a second removal inside the window must restart the timer.
  // It carries the menu's id, so the sentence can offer the way back (r107 menu-4).
  const [taken, setTaken] = useState<string | null>(null);
  const [backSaid, setBackSaid] = useState<string | null>(null);
  const [putting, setPutting] = useState(false);
  // A put-back that failed: the sentence and its button stay, with the reason, until a try works
  // or another read is taken off. The read is nowhere else on the page, so no timer takes it away.
  const [backFailed, setBackFailed] = useState<{ menuId: string; text: string } | null>(null);
  const holdTaken = putting || backFailed?.menuId === taken;
  useEffect(() => {
    if (!taken || holdTaken) return;
    const t = window.setTimeout(() => setTaken(null), 4000);
    return () => window.clearTimeout(t);
  }, [taken, holdTaken]);
  useEffect(() => {
    if (!backSaid) return;
    const t = window.setTimeout(() => setBackSaid(null), 4000);
    return () => window.clearTimeout(t);
  }, [backSaid]);
  const putBack = async (menuId: string) => {
    setPutting(true);
    setBackFailed(null);
    try {
      await restoreFailedRead(menuId);
      setTaken(null);
      setBackSaid('Back on the list.');
      refresh();
    } catch (err) {
      // Kept: `taken` stays, so the button to try again stays with it.
      setBackFailed({ menuId, text: reasonOf(err) });
    } finally {
      setPutting(false);
    }
  };
  const { q } = useKeptMenus();
  const currency = useHouseCurrencyCode();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ['menu'] });
  const takenSaid = taken ? (
    <>
    <p role="status" className="cl-said" style={{ marginTop: 10 }} data-testid="menu-removed-said">
      Taken off the list.{' '}
      {canManage ? (
        <button type="button" className="cl-btn cl-focus mdv-touch" data-testid="menu-removed-restore" disabled={putting} onClick={() => void putBack(taken)}>
          {putting ? 'Putting back…' : 'Put it back'}
        </button>
      ) : null}
    </p>
    {backFailed?.menuId === taken ? (
      <p role="alert" className="cl-said" style={{ marginTop: 6 }} data-testid="menu-restore-failed">
        {backFailed.text}
      </p>
    ) : null}
    </>
  ) : backSaid ? (
    <p role="status" className="cl-said" style={{ marginTop: 10 }} data-testid="menu-restored-said">
      {backSaid}
    </p>
  ) : null;
  // The row for a read is held from the click until the read settles (r103 menu-7,
  // walk F1). It lives here, not in the cached list: a refetch (the 5 s poll the
  // server's own "reading" rows start) replaces the cache and would drop it, and
  // the row would leave and come back, two shifts nobody asked for. `id` is the
  // kept read's id once the server has one; from then on the list's own row stands in.
  const [held, setHeld] = useState<{ about: ReadAbout; id: string | null } | null>(null);
  const zone = q.data?.timezone ?? null;
  const kept = q.data?.versions ?? [];
  // Named among the kept menus only: the held row never renames a real one ("(1 of 2)").
  const labels = versionLabels(kept, zone);
  const nameOf = (v: MenuVersion) => labels.get(v.menuId) ?? versionLabel(v, false, zone);
  const heldRow = q.data && held && !(held.id && kept.some((v) => v.menuId === held.id)) ? readingNow(held.about) : null;
  const rows = heldRow ? [heldRow, ...kept] : kept;
  const heldLabel = (v: MenuVersion) =>
    v.menuDate ? versionLabel(v, false, zone) : `the menu being read${v.cadence && v.cadence !== 'none' ? ` (${v.cadence})` : ''}`;

  // A house with nothing kept is here to read its first menu: the form leads. The order is fixed at the
  // first answer, so the form does not move under a person while their first read is on its way.
  const order = useRef<boolean | null>(null);
  if (order.current === null && q.data) order.current = kept.length === 0;
  const first = order.current === true;

  const list = (
    <section key="list" className="menu-part" aria-labelledby="menu-versions-h">
      <h2 id="menu-versions-h">Menus kept</h2>
      {q.isLoading ? (
        // Room for the settled block (p1 measured 324 -> 383 px at 375 wide)
        // so the sections below do not jump when the read answers.
        <p className="cl-said" role="status" style={{ marginTop: 12, minHeight: SETTLED_ROOM }} data-testid="menu-versions-loading">
          Reading the menus this house has kept…
        </p>
      ) : q.isError ? (
        <>
          <MenusUnread error={q.error} retrying={q.isFetching} onRetry={() => void q.refetch()} retryAbove={retryAbove} />
          {/* A choice made just before the list failed to read again is still said. */}
          {said ? (
            <p role="status" className="cl-said mdv-settle" style={{ marginTop: 10 }} data-testid="menu-list-choice-said">
              {said}
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p className="cl-said" data-testid="menu-versions-standing">
            {rows.length === 0 ? (
              'No menu has been read yet.'
            ) : (
              <>
                {q.data?.current ? `Current: ${nameOf(q.data.current)}.` : 'No menu is current yet.'}{' '}
                {q.data?.lastUsed ? `Last one used: ${nameOf(q.data.lastUsed)}.` : 'No earlier menu has been used.'}
              </>
            )}
          </p>
          {q.data && rows.length > 0 ? (
            <>
            <ul className="menu-lines" aria-label="Menus kept">
                  {rows.map((v) => (
                    <VersionRow
                      key={v.menuId}
                      v={v}
                      label={v.menuId === READING_NOW ? heldLabel(v) : nameOf(v)}
                      canManage={canManage}
                      lastUsedId={q.data?.lastUsed?.menuId ?? null}
                      zone={zone}
                      planning={planFor === v.menuId}
                      onRemoved={() => {
                        setBackSaid(null);
                        setBackFailed(null);
                        setTaken(v.menuId);
                        refresh();
                      }}
                      onStale={refresh}
                      onPlan={(id) => {
                        setSaid(null);
                        setPlanFor(id);
                      }}
                    />
                  ))}
            </ul>
            {(() => {
              // An older gateway sends no zone at all: its dates were never the house's, and nothing new is said.
              const clock = q.data.timezone === undefined ? null : deviceClockNote(zone, q.data.timezoneReason);
              return clock ? (
                <p className="cl-note" data-testid="menu-versions-clock">
                  {clock}
                </p>
              ) : null;
            })()}
            {q.data.namesReadable === false ? (
              <p className="cl-note">{q.data.namesReason ?? 'Who read or chose these menus could not be named.'}</p>
            ) : null}
            {planFor ? (
              <div className="menu-planbox">
              <PlanChecks key={`checks-${planFor}`} menuId={planFor} />
              <MenuPlan
                key={planFor}
                menuId={planFor}
                canManage={canManage}
                onCancel={() => setPlanFor(null)}
                onDone={(r, lines) => {
                  const chosenOne = q.data?.versions.find((v) => v.menuId === r.menuId);
                  setPlanFor(null);
                  setSaid(makeCurrentSentence(r, chosenOne ? nameOf(chosenOne) : undefined, lines, currency));
                  refresh();
                }}
              />
              </div>
            ) : null}
            {/* Menu walk 2026-11-12: this sentence sat under the read form, right
                below that form's line about a different read. It is about a
                menu in this list, so it stands where its plan stood, and it
                names the menu. */}
            {said ? (
              <p role="status" className="cl-said mdv-settle" style={{ marginTop: 10 }} data-testid="menu-list-choice-said">
                {said}
              </p>
            ) : null}
            {takenSaid}
            </>
          ) : (
            takenSaid
          )}
          {canManage ? <TakenOffFold off={q.data?.takenOff ?? []} zone={zone} onBack={refresh} /> : null}
        </>
      )}
    </section>
  );
  const form = (
    <section key="form" className="menu-part" aria-label="Read a menu">
      <h2 className="menu-readhead">{first ? 'Read your menu' : 'Read a new menu'}</h2>
      <ReadMenuForm
        canManage={canManage}
        onRead={(menuId) => {
          if (menuId) setHeld((h) => (h ? { ...h, id: menuId } : h));
          refresh();
        }}
        currentMenuId={q.data ? (q.data.current?.menuId ?? null) : undefined}
        zone={zone}
        // Held from the click, inside the 500 ms that a person's own input is
        // allowed to move the page, so it does not arrive seconds later and push
        // the page down. It stays until the list has been read again after the read settles.
        onReadStart={(about) => setHeld({ about, id: null })}
        onReadEnd={() => void queryClient.invalidateQueries({ queryKey: ['menu'] }).then(() => setHeld(null))}
        onChosen={() => {
          // The list's own sentence was about an earlier choice.
          setSaid(null);
          setPlanFor(null);
        }}
      />
    </section>
  );

  return (
    <div className="menu-kept-view">
      {first ? [form, list] : [list, form]}
      <Why>
        <p>
          Every menu this house reads is kept: the file and the lines it found. Reading one does not change the
          current menu or any price; choosing it does.
        </p>
        <p>Several photos make one menu. A spreadsheet or CSV works too.</p>
      </Why>
    </div>
  );
}

/**
 * Failed reads taken off the list (r108 menu-2, DD-r108-59). The 4 s sentence's
 * 'Put it back' is the quick way; this fold is the way that does not expire, and
 * it is still there after a reload. No timer. A read put back leaves the fold at
 * once and is on the list again: no row-leave animation (DD-r102-9, DD-r103-7),
 * and a native <details> opens without motion (ADR 0112). Owner and manager only,
 * like taking it off.
 */
function TakenOffFold({ off, zone, onBack }: { off: MenuVersion[]; zone: string | null; onBack: () => void }) {
  const [said, setSaid] = useState<string | null>(null);
  const [putting, setPutting] = useState<string | null>(null);
  const putBack = async (v: MenuVersion) => {
    setPutting(v.menuId);
    try {
      await restoreFailedRead(v.menuId);
      setSaid(`Back on the list: ${versionLabel(v, false, zone)}.`);
      onBack();
    } catch (err) {
      setSaid(reasonOf(err));
    } finally {
      setPutting(null);
    }
  };
  return (
    <>
      {off.length > 0 ? (
        <details style={{ marginTop: 12 }} data-testid="menu-taken-off">
          <summary className="cl-note cl-focus" style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>
            Taken off the list ({off.length})
          </summary>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
            {off.map((v) => (
              <li key={v.menuId} className="cl-said" data-testid="menu-taken-off-row" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                <span>
                  {versionLabel(v, false, zone)}: taken off {day(v.retiredAt, zone)}
                  {v.retiredBy?.name ? ` by ${v.retiredBy.name}` : ''}. The file is kept.
                </span>
                <button
                  type="button"
                  className="cl-btn cl-focus"
                  style={{ minHeight: 44 }}
                  data-testid="menu-taken-off-restore"
                  disabled={putting !== null}
                  onClick={() => void putBack(v)}
                >
                  {putting === v.menuId ? 'Putting back…' : 'Put back'}
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {said ? (
        <p role="status" className="cl-said" style={{ marginTop: 10 }} data-testid="menu-taken-off-said">
          {said}
        </p>
      ) : null}
    </>
  );
}

export default MenuVersions;
