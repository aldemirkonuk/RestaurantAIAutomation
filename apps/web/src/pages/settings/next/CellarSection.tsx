/**
 * Cellar registers — which drinks registers this house actually carries.
 *
 * The eleventh register, added 2026-09-03 on the founder's answer that a fixed
 * four-register cellar makes two false statements at once to a house that
 * carries none of them: it asserts the programme exists, and then asserts it is
 * empty.
 *
 * THE CONTROL IS NOT THIS PAGE'S, DELIBERATELY.
 * `CellarRegistersControl` lives in `pages/cellar/next/` and is mounted here.
 * It owns the inference, the evidence line and the "you are switching on a
 * register with no rows" ask; a second implementation in this directory would
 * give the product two answers to one question, and the answer this page could
 * give would be the worse one — it has no access to the books the inference
 * reads. So this register supplies what Settings is for (where the value is
 * kept, who may change it, what changing it does) and mounts the control whole.
 *
 * The same reasoning governs the data: `useCellarRegisters` is the cellar's own
 * hook, tenant-keyed by `activeRestaurantId`, and it is called HERE rather than
 * in `useSettingsNextData` — this register's fetch is owned by the cellar
 * rebuild, not duplicated into this page's own data layer. (Before sketch
 * 109A, 2026-09-17, this was ALSO the one register that fetched lazily,
 * matching the rest of the page; the interview now renders every register
 * together, so this hook fires on mount exactly like the others do.)
 */

import { useAuth } from '@/contexts/AuthContext';
import CellarRegistersControl from '@/pages/cellar/next/CellarRegistersControl';
import {
  GAZETTEER_MEASURE_IDS,
  HOLD_CEREMONIES,
  useCellarRegisters,
  useCellarSettings,
  type GazetteerMeasureId,
  type HoldCeremony,
} from '@/pages/cellar/next/useCellarNextData';
import '@/pages/cellar/next/cellar-next.css';
import { FoldRow, type RowTone } from '@/components/settings/HouseList';
import { About, Choice, Note, SaveFailure, Toggle } from './SectionKit';

// FIXED 2026-09-19 (cellar re-verification, blocking): `auto` used to read
// "Click sends it" — the exact no-hold design ADR 0160 sec110 item 6's
// correction rules out ("the hold stays the one deliberate act in both
// modes"). Both options hold; they differ only in the question after it.
const CEREMONY_LABEL: Record<HoldCeremony, string> = {
  hold: 'Hold, then "are you sure?"',
  auto: 'Hold, sends immediately',
};

const MEASURE_LABEL: Record<GazetteerMeasureId, string> = {
  bottles: 'Bottles on hand',
  titles: 'Titles carried',
  par: 'At or under their own par',
  offbook: 'Carried, not in the wine library',
  parUnset: 'No par recorded',
  registers: 'Registers carried',
};

/**
 * The order-hold ceremony and the "in the building tonight" measures — ADR
 * 0160 sec110 items 6 and 2. Both live on `restaurant_cellar_settings`
 * (migration 20260922230000) behind one hook, `useCellarSettings`, for the
 * same reason `CellarRegistersControl` is mounted rather than reimplemented
 * above: the cellar page owns this data and this read model, Settings owns
 * where it is changed.
 */
function CellarSettingsControls() {
  const settings = useCellarSettings();
  const s = settings.data;

  // ADR 0160 sec110 item 6, answered 2026-09-18: "owners and managers" may
  // change the order-hold ceremony; staff see the current choice but cannot
  // change it — same idiom as `UsualCurrencySection.tsx`'s `canManage`. The
  // gateway enforces this independently (`cellar-settings.service.ts`); this
  // is the honest UI for that rule, not a substitute for it — a staff
  // member who somehow submitted anyway would still be refused server-side.
  // FIXED 2026-09-19 (cellar re-verification, minor): the server
  // (`cellar-settings.service.ts`'s `write()`) has always also accepted
  // `admin`, matching `RolesGuard`'s own owner/manager/admin vocabulary —
  // this client gate omitted it, so an admin saw a disabled control they
  // could still change via a direct API call. Cosmetic-only (the server was
  // always the real gate, and was never more permissive than intended), but
  // the client should say the same thing the server enforces.
  const { activeRole, user } = useAuth();
  const role = activeRole ?? user?.role ?? null;
  // `admin` is a real role the gateway accepts here (and elsewhere —
  // `ReceivingHome.tsx`/`ReceivingNext.tsx` gate on it too) but is not one of
  // the three values `AuthContext`'s own `Role` type declares
  // (`"owner" | "manager" | "staff"`, `AuthContext.tsx`); `.toLowerCase()`
  // widens the comparison's type to `string` rather than assert around a
  // stale type, the same idiom those two pages already use for this exact
  // mismatch. `role` itself stays as given for the "Signed in as" line below.
  const roleForGate = (role ?? '').toLowerCase();
  const canChangeCeremony = roleForGate === 'owner' || roleForGate === 'manager' || roleForGate === 'admin';

  const toggleMeasure = (id: GazetteerMeasureId, on: boolean) => {
    const next = on
      ? [...s.gazetteerMeasures, id]
      : s.gazetteerMeasures.filter((m) => m !== id);
    settings.save.mutate({ gazetteerMeasures: next });
  };

  // A FAILED read is a third state, distinct from "never configured" (which
  // is a real, readable answer: nobody has saved a choice yet) — collapsing
  // them said "Never configured" over an outage and drew the default tiles
  // as if that were the house's own choice. `readable` comes from the same
  // hook's unread-default fallback, so this is true exactly when the GET
  // actually answered.
  const readFailed = !settings.loading && !s.readable;

  const stands = (say: string): { value: string; tone: RowTone } => (
    settings.loading ? { value: 'Loading…', tone: 'quiet' }
      : readFailed ? { value: 'Could not be read', tone: 'bad' }
        : { value: say, tone: 'plain' }
  );
  const shown = GAZETTEER_MEASURE_IDS.filter((id) => s.gazetteerMeasures.includes(id)).length;

  return (
    <>
      <FoldRow label="Sending an order" {...stands(CEREMONY_LABEL[s.holdCeremony])}>
      {readFailed ? (
        <p role="alert" className="st-failed">
          This house's cellar settings could not be read{s.readError ? ` — ${s.readError}` : ''}. The
          controls below are disabled rather than showing a guessed value.
        </p>
      ) : (
        <Note>
          Hold is the default. Either way, every order still goes to the vendor.
        </Note>
      )}
      {readFailed || !canChangeCeremony ? null : (
        <Note>
          &ldquo;Sends immediately&rdquo; still holds first, but skips the are-you-sure on every order from now on.
        </Note>
      )}
      <Choice<HoldCeremony>
        label="Order-hold ceremony"
        value={s.holdCeremony}
        disabled={settings.loading || readFailed || !canChangeCeremony}
        options={HOLD_CEREMONIES.map((v) => ({ value: v, label: CEREMONY_LABEL[v] }))}
        onChange={(v) => settings.save.mutate({ holdCeremony: v })}
      />
      {!settings.loading && !readFailed && !canChangeCeremony ? (
        <p
          className="st-caption"
          data-testid="cellar-ceremony-readonly"
        >
          {role ? `Signed in as ${role} at this house — ` : 'This session holds no role at this house — '}
          only an owner, a manager, or an admin may change it.
        </p>
      ) : null}
      <SaveFailure
        failed={settings.save.isError ? { message: settings.save.error instanceof Error ? settings.save.error.message : 'no reason given' } : null}
        what="The ceremony on the cellar page did not change."
      />
      </FoldRow>

      <FoldRow label="In the building tonight" {...stands(`${shown} of ${GAZETTEER_MEASURE_IDS.length} shown`)}>
      <Note>
        What the cellar overview shows. Off means not drawn, never drawn as zero.
      </Note>
      <div className="st-checks">
        {GAZETTEER_MEASURE_IDS.map((id) => (
          <label
            key={id}
          >
            {MEASURE_LABEL[id]}
            <Toggle
              checked={s.gazetteerMeasures.includes(id)}
              disabled={settings.loading || readFailed || settings.save.isPending}
              label={MEASURE_LABEL[id]}
              onChange={(next) => toggleMeasure(id, next)}
            />
          </label>
        ))}
      </div>
      {readFailed ? null : !settings.loading && !s.gazetteerMeasuresConfigured ? (
        <p className="st-caption">
          Never configured — the cellar page is showing its own default four.
        </p>
      ) : null}
      </FoldRow>
    </>
  );
}

function registersStand(registers: ReturnType<typeof useCellarRegisters>): { value: string; tone: RowTone } {
  if (registers.loading) return { value: 'Loading…', tone: 'quiet' };
  if (registers.error || !registers.data) return { value: 'Could not be read', tone: 'bad' };
  const rows = registers.data.registers;
  const kept = rows.filter((r) => r.carried);
  const look = rows.filter((r) => r.needsEvidence || (!r.carried && (r.strandedItems ?? 0) > 0)).length;
  const said = kept.length ? `${kept.length} of ${rows.length} kept` : 'Nothing chosen yet';
  if (look) return { value: `${said} · ${look} to look at`, tone: 'warn' };
  return { value: said, tone: kept.length ? 'plain' : 'quiet' };
}

export function CellarSection() {
  const registers = useCellarRegisters();

  return (
    <>
      <div className="hl-panel st-panel">
      <FoldRow label="Lists you keep" {...registersStand(registers)}>
      <div className="st-registers"><CellarRegistersControl
        compact
        readout={registers.data}
        loading={registers.loading}
        error={registers.error}
        saving={registers.save.isPending}
        saveError={registers.save.error instanceof Error ? registers.save.error.message : null}
        onChange={(rows, source) => registers.save.mutateAsync({ registers: rows, source })}
      /></div>
      </FoldRow>
      <CellarSettingsControls />
      </div>

      <About label="How these are used">
        <p>
          The cellar draws only the lists you keep, so a house that pours no spirits is never shown an empty spirits
          list. Whiskey is kept separate from spirits, and soft drinks from non-alcoholic.
        </p>
        <p>
          An <em>inferred</em> answer is never written down: only a person’s own statement becomes a row, which is why a
          line can read “the books suggest this” and still have no answer behind it. No date is kept for each answer.
        </p>
      </About>
    </>
  );
}

export default CellarSection;
