/**
 * OneTapSheet — "A one-tap action of your own", the owed act on `/`.
 *
 * WHAT WAS OWED. The rebuilt rail (`OneTapPanel`) could raise a person's action
 * from a four-field expander: title, a line of context, a URL and a priority.
 * The two legacy surfaces it replaced could do more — `QuickActionsPanel.tsx:332`
 * let a person pick an ICON and a colour theme and then EDIT or DELETE the
 * action afterwards, and `pages/Notifications.tsx:1705` added templates and a
 * live preview. Census 102 gives the act a SHEET: a person's own act is one
 * object, and writing one is not scanning a list — the reader leaves the rail
 * behind while they compose it.
 *
 * WHAT CARRIES OVER, AND THE ONE THING THAT DOES NOT
 * --------------------------------------------------
 * Carried: title, description, where it is done (with the legacy's own href
 * rule — `data/quickActions.ts:206`), how much it presses, the MARK it wears,
 * editing an action already on the rail, and taking one off it.
 *
 * NOT carried, deliberately: the six-colour theme picker (wine · emerald ·
 * blue · amber · rose · purple). ADR 0112 rule 8 gives this house ONE chromatic
 * colour — İznik teal, `--seal` — on paper or warm charcoal. A per-action
 * colour is the thing that rule exists to refuse, so the field is dropped
 * rather than re-skinned; the gateway keeps its `color` column and simply never
 * hears from this sheet. The MARK replaces it: a small lucide glyph the card
 * actually renders, so the field means something on the rail rather than being
 * a value only the database sees.
 *
 * WHAT IT WRITES, AND WHERE
 * -------------------------
 *   create  POST   /one-tap-actions              one-tap-actions.controller.ts:146
 *   edit    PUT    /one-tap-actions/:actionId    one-tap-actions.controller.ts:195
 *   remove  DELETE /one-tap-actions/:actionId    one-tap-actions.controller.ts:333
 *
 * Every one of them takes `restaurant_id` and the author from the token
 * (`createAction` stamps `user.userId`, the `public.users` id the JWT carries),
 * never from this body. The sheet sends no restaurant and no author at all.
 *
 * THE THREE TRIGGERS THE CENSUS DREW. The drawing offers "When I tap it", "On a
 * threshold" and "On a schedule". Only the first exists: `one_tap_actions` has
 * no trigger column and no scheduler reads it. The other two are rendered
 * DISABLED with the sentence that says what is not built — ADR 0083, and the
 * same treatment `one-tap-acts.ts` already gives an unbuilt workflow. A chip
 * that silently did nothing would be exactly the "absence reported as health"
 * fault this layer is being built to end.
 *
 * THE STUB (sketch 103, 1b). Esc does not destroy what was typed: the form
 * state lives on the panel, so closing the sheet leaves a stub on the rail's
 * opener and re-opening finds the words where they were left. Nothing in a
 * kitchen is thrown away because someone walked past it.
 */

import { useEffect, useMemo, useRef, type CSSProperties, type FormEvent } from 'react';
import {
  Bell,
  BookOpen,
  Boxes,
  ClipboardList,
  Hand,
  Lock,
  Mail,
  Truck,
  Wine,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { ActButton, Sheet, useAct } from '@/components/mudavym';
import type { OneTapAction, Register } from './OneTapPanel';

/**
 * The marks an action may wear.
 *
 * A closed set, not free text: the card renders the glyph, so a name the map
 * does not hold would draw nothing and the person who chose it would never know
 * why. `Zap` is the gateway's own default (`one-tap-actions.service.ts:227`), so
 * it is first and an action written before this sheet existed still draws.
 */
export const ONE_TAP_MARKS: { name: string; icon: LucideIcon; label: string }[] = [
  { name: 'Zap', icon: Zap, label: 'A standing act' },
  { name: 'Wine', icon: Wine, label: 'A bottle' },
  { name: 'Boxes', icon: Boxes, label: 'Stock' },
  { name: 'Truck', icon: Truck, label: 'A delivery' },
  { name: 'Mail', icon: Mail, label: 'A letter' },
  { name: 'ClipboardList', icon: ClipboardList, label: 'A list' },
  { name: 'BookOpen', icon: BookOpen, label: 'The book' },
  { name: 'Bell', icon: Bell, label: 'A reminder' },
];

const MARK_BY_NAME = new Map(ONE_TAP_MARKS.map((m) => [m.name, m.icon]));

/** The glyph an action wears, or `Zap` — never nothing, never an invented one. */
export function markFor(name: string | null | undefined): LucideIcon {
  return (name && MARK_BY_NAME.get(name)) || Zap;
}

/**
 * The legacy rule for where an action goes, verbatim from
 * `data/quickActions.ts:206-208`. Restated rather than imported because a page
 * under `pages/<page>/next` does not depend on the legacy data module it replaces;
 * the citation is the contract, and `OneTapSheet.test.tsx` pins all four cases.
 */
export function isPlaceAnActionCanGo(href: string): boolean {
  const h = href.trim();
  return h.startsWith('/') || h.startsWith('https://') || h.startsWith('http://');
}

export interface OneTapDraft {
  title: string;
  description: string;
  actionUrl: string;
  priority: 'low' | 'medium' | 'high';
  mark: string;
}

export const EMPTY_DRAFT: OneTapDraft = {
  title: '',
  description: '',
  actionUrl: '',
  priority: 'medium',
  mark: 'Zap',
};

/** Whether the draft holds anything a person would mind losing. */
export function draftHasWords(d: OneTapDraft): boolean {
  return (
    d.title.trim() !== '' ||
    d.description.trim() !== '' ||
    d.actionUrl.trim() !== '' ||
    d.mark !== EMPTY_DRAFT.mark ||
    d.priority !== EMPTY_DRAFT.priority
  );
}

/** The draft an action already on the rail reads back as. */
export function draftOf(a: OneTapAction & { icon?: string | null }): OneTapDraft {
  const p = a.priority === 'low' || a.priority === 'high' ? a.priority : 'medium';
  return {
    title: a.title ?? '',
    description: a.description ?? '',
    actionUrl: a.actionUrl ?? '',
    priority: p,
    mark: a.icon ?? 'Zap',
  };
}

const PRESSES: { value: OneTapDraft['priority']; label: string }[] = [
  { value: 'low', label: 'When there is time' },
  { value: 'medium', label: 'Today' },
  { value: 'high', label: 'Before service' },
];

export interface OneTapSheetProps {
  open: boolean;
  onClose: () => void;
  /** The draft, owned by the rail so Esc leaves a stub rather than a bin. */
  draft: OneTapDraft;
  onDraft: (next: OneTapDraft) => void;
  /** The action being edited, or null when this is a new one. */
  editing: OneTapAction | null;
  /** Write it. Resolves when the gateway accepted it; throws otherwise. */
  onSave: (draft: OneTapDraft, editingId: string | null) => Promise<void>;
  /** Take an action off the rail. Only offered while editing one. */
  onRemove: (id: string) => Promise<void>;
  busy: boolean;
  /** The last thing that did NOT happen, in the gateway's own words. */
  failureNote: string | null;
  /** The rail's own read — so an unreadable rail is never drawn as an empty one. */
  register: Register;
}

export function OneTapSheet({
  open,
  onClose,
  draft,
  onDraft,
  editing,
  onSave,
  onRemove,
  busy,
  failureNote,
  register,
}: OneTapSheetProps) {
  const titleRef = useRef<HTMLInputElement | null>(null);

  const urlProblem = useMemo(() => {
    const h = draft.actionUrl.trim();
    if (h === '') return null;
    return isPlaceAnActionCanGo(h)
      ? null
      : 'Where it is done has to start with / for a page in this house, or with https:// for somewhere outside it. Nothing is saved until it does.';
  }, [draft.actionUrl]);

  const complete = draft.title.trim() !== '' && !urlProblem;
  const saving = useAct(() => onSave(draft, editing?.id ?? null));
  const removing = useAct((id: string) => onRemove(id));
  const { reset: forgetSave } = saving;
  const { reset: forgetRemove } = removing;
  useEffect(() => {
    if (open) return;
    forgetSave();
    forgetRemove();
  }, [open, forgetSave, forgetRemove]);

  const set = (patch: Partial<OneTapDraft>) => onDraft({ ...draft, ...patch });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!complete || busy) return;
    void saving.go();
  };

  const field: CSSProperties = {
    // 16px, so a phone does not zoom in on focus.
    fontSize: 16,
    width: '100%',
    minHeight: 44,
    marginTop: 4,
    padding: '8px 12px',
    borderRadius: 8,
    border: '1px solid var(--paper-2)',
    background: 'var(--paper-0)',
    color: 'var(--ink-1)',
  };

  /* The rail's own count, and — when it could not be read — the fact that it
     could not be read. An action written against a rail nobody could count is
     still written; it is the COUNT that is unknown, and it says so. */
  // DASH-W27: "stands" means pending, as on the desk itself (`OneTapPanel`'s
  // `pending`); a done or ruled-out action is in the register but no longer
  // stands, so counting every row said 1 beside a desk that said 0.
  const standing = register.state === 'ready' ? register.rows.filter((a) => a.status === 'pending').length : 0;
  const railLine =
    register.state === 'ready'
      ? `${standing} ${standing === 1 ? 'task is' : 'tasks are'} open on this list, read just now.`
      : register.state === 'loading'
        ? 'The list is still being read, so how many tasks are open is not known yet.'
        : register.failure.forbidden
          ? 'This account may not read the list, so how many tasks are open is not known. It is not an empty list.'
          : 'The list couldn’t be reached just now, so how many tasks are open is not known. It is not an empty list.';

  return (
    <Sheet
      open={open}
      onClose={onClose}
      /* THE CONTRACT IS THE NAME (sketch 103, 1e). What it asks, what it
         writes, what leaving costs — one sentence, and the ear gets the same
         thing the eye does. */
      label={
        editing
          ? 'Change a task. Saving writes it to this house’s list under your name. Leaving writes nothing and keeps your words.'
          : 'Write a task of your own. Saving puts it on this house’s list under your name. Leaving writes nothing and keeps your words.'
      }
      title={editing ? 'Change this task' : 'A task of your own'}
      closeLabel="Leave it"
      initialFocusRef={titleRef}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-[13px] text-inkm-4">
            A task names what it will do before it does it.
          </span>
          <div className="flex items-center gap-2">
            {editing && (
              <ActButton
                tone="none"
                state={removing.state}
                disabled={busy && removing.state !== 'busy'}
                busyLabel="Removing…"
                doneLabel="Removed"
                data-testid="one-tap-remove"
                onClick={() => void removing.go(editing.id)}
                className="dn-btn mdv-press"
              >
                Remove this task
              </ActButton>
            )}
            <ActButton
              tone="none"
              type="submit"
              form="one-tap-form"
              state={saving.state}
              disabled={!complete || (busy && saving.state !== 'busy')}
              busyLabel="Saving…"
              doneLabel="Saved"
              data-testid="one-tap-save"
              className="dn-btn dn-btn--main mdv-press"
            >
              {editing ? 'Save the change' : 'Add this task'}
            </ActButton>
          </div>
        </div>
      }
    >
      <form id="one-tap-form" onSubmit={submit} className="flex flex-col gap-6 p-4">
        <label className="block text-[13px] text-inkm-4">
          What it does
          <input
            ref={titleRef}
            style={field}
            value={draft.title}
            onChange={(e) => set({ title: e.target.value })}
            placeholder="Reorder Öküzgözü to par"
            data-testid="one-tap-title"
            required
          />
        </label>

        <label className="block text-[13px] text-inkm-4">
          A line of context (optional)
          <input
            style={field}
            value={draft.description}
            onChange={(e) => set({ description: e.target.value })}
            placeholder="Two bottles left against a par of six"
            data-testid="one-tap-description"
          />
        </label>

        <label className="block text-[13px] text-inkm-4">
          Where it is done (optional)
          <input
            style={field}
            value={draft.actionUrl}
            onChange={(e) => set({ actionUrl: e.target.value })}
            placeholder="/inventory"
            aria-invalid={urlProblem ? true : undefined}
            data-testid="one-tap-url"
          />
        </label>
        {urlProblem && (
          <p role="status" data-testid="one-tap-url-problem" className="-mt-2 text-[13px] text-inkm-2">
            {urlProblem}
          </p>
        )}

        <fieldset className="border-0 p-0">
          <legend className="text-[13px] text-inkm-4">How much it presses</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {PRESSES.map((p) => {
              const on = draft.priority === p.value;
              return (
                <button
                  key={p.value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => set({ priority: p.value })}
                  className={`mdv-press min-h-11 rounded-lg border px-3 text-[14px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-seal ${
                    on
                      ? 'border-seal-ring bg-seal-tint font-semibold text-seal'
                      : 'border-paper-2 text-inkm-2'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="border-0 p-0">
          <legend className="text-[13px] text-inkm-4">The mark it wears</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {ONE_TAP_MARKS.map((m) => {
              const on = draft.mark === m.name;
              const Icon = m.icon;
              return (
                <button
                  key={m.name}
                  type="button"
                  aria-pressed={on}
                  aria-label={m.label}
                  title={m.label}
                  onClick={() => set({ mark: m.name })}
                  className={`mdv-press inline-flex h-11 w-11 items-center justify-center rounded-lg border focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-seal ${
                    on ? 'border-seal-ring bg-seal-tint text-seal' : 'border-paper-2 text-inkm-2'
                  }`}
                >
                  <Icon size={18} strokeWidth={1.75} aria-hidden />
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* ── Runs ──────────────────────────────────────────────────────────
            One of these three exists. The other two say so rather than
            pretending: `one_tap_actions` carries no trigger, and nothing reads
            this table on a threshold or a clock. ADR 0083. */}
        <fieldset className="border-0 p-0">
          <legend className="text-[13px] text-inkm-4">Runs</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            <span
              data-testid="one-tap-trigger-tap"
              className="inline-flex items-center gap-2 min-h-11 rounded-lg border border-seal-ring bg-seal-tint px-3 text-[14px] font-semibold text-seal"
            >
              <Hand size={14} strokeWidth={1.75} aria-hidden />
              When I tap it
            </span>
            {['On a threshold', 'On a schedule'].map((label) => (
              <button
                key={label}
                type="button"
                disabled
                aria-disabled="true"
                className="inline-flex cursor-not-allowed items-center gap-2 min-h-11 rounded-lg border border-paper-2 px-3 text-[14px] text-inkm-4"
              >
                <Lock size={14} strokeWidth={1.75} aria-hidden />
                {label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[13px] text-inkm-4" data-testid="one-tap-trigger-note">
            {/* DASH-W28 (P5): the same fact without our internals. */}
            A task here runs when a person taps it. Running on a threshold or on a
            schedule isn’t built yet, so those two are shut rather than saved and ignored.
          </p>
        </fieldset>

        <p className="border-t border-paper-2 pt-2.5 text-[13px] text-inkm-4">
          {railLine} A task you write is recorded against your name. Adding it
          sends nothing and orders nothing; anything it leads to still needs its own seal.
        </p>

        {failureNote && (
          <p role="status" data-testid="one-tap-failure" className="text-[13px] text-inkm-2">
            {failureNote}
          </p>
        )}
      </form>
    </Sheet>
  );
}

export default OneTapSheet;
