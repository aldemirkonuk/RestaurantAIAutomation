/**
 * Register 14 — What changed here.
 *
 * For two passes this page opened by admitting it could not answer its own most
 * important question: *"Nothing here records who changed a setting — no table
 * on this page carries an author column."* That sentence was true of the
 * settings tables and false of the database. `public.system_audit_log` has
 * existed since the baseline (20260805000000:5553-5568) with `actor_type`,
 * `actor_id`, `action`, `entity_type`, `entity_id`, `changes jsonb`,
 * `restaurant_id` and `created_at`; `recordAccessChange`
 * (`apps/api-gateway/src/team/access-audit.ts:81`) has been filing role changes
 * and removals into it since ADR 0088; the /logs timeline already reads it.
 * Settings simply never called it.
 *
 * So this register is not a new table and not a migration. It is the caller
 * settings never had (`apps/api-gateway/src/settings-audit/`), wired into the
 * three writes this page owns, plus one read route.
 *
 * TWO HONESTY RULES IT LIVES BY.
 *
 * 1. **An empty list is not a quiet house.** Recording began on the day this
 *    shipped; everything before it left no row anywhere and never will. The
 *    register says so above the list rather than letting a reader conclude
 *    nobody has ever changed anything.
 * 2. **An unreadable log is not an empty one.** `readable: false` renders as a
 *    sentence naming the failure, with a Try again — the same four states every
 *    other register on this page has.
 *
 * WHAT IT CANNOT DO, SAID PLAINLY: it covers the registers whose writes go
 * through the modules this pass owns — Features, Vendor terms, Approval
 * thresholds — plus the two team-access actions that already filed. The other
 * eight registers write through services this pass was not cleared to edit, and
 * the footer names them rather than letting their silence read as "nothing
 * changed there".
 */

import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { About, Action, Micro, Note, Register } from './SectionKit';
import { EM, fmtExact, fmtWhen } from './st-format';
import type { LedgerEntry, LedgerRegister, SettingsNextData } from './useSettingsNextData';

/** Registers whose writes do NOT reach this log yet, and where they go instead. */
const NOT_YET_FILED: Array<{ id: string; label: string; hint: string }> = [
  // Each hint was the gateway service that writes the register
  // (restaurant-templates, notifications, organizations, user-preferences x3,
  // calendar-links, cellar-registers .service.ts); the page says where the
  // change is kept instead (reports lane r3).
  { id: 'email', label: 'Email sign-off', hint: 'kept with the mail templates' },
  { id: 'notifications', label: 'Notifications', hint: "kept with each person's alerts" },
  { id: 'locations', label: 'Locations & chains', hint: "kept with the house's group" },
  { id: 'map', label: 'Map', hint: "kept with each person's preferences" },
  { id: 'services', label: 'Services & permissions', hint: "kept with each person's preferences" },
  { id: 'pos', label: 'Point of sale', hint: "kept with each person's preferences" },
  { id: 'calendar', label: 'Calendar links', hint: 'kept with the calendar links' },
  { id: 'cellar', label: 'Cellar registers', hint: 'kept with the cellar registers' },
];

/** Actions whose consequence deserves the seal-tinted band. */
const GRAVE = new Set(['team_member_removed']);

function isGrave(entry: LedgerEntry): boolean {
  if (GRAVE.has(entry.action)) return true;
  // Granting autonomous sending is the one settings change that can put an
  // unread email in front of a vendor. It reads differently from a unit change.
  return Boolean(
    entry.fields.enable_ai_autonomous_send &&
      entry.fields.enable_ai_autonomous_send.to === true,
  );
}

function readable(value: unknown): string {
  if (value === null || value === undefined) return EM;
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (Array.isArray(value)) return value.length === 0 ? 'none' : value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** "Anadolu Şarapçılık order cutoff" — what the row is about, in a phrase. */
function headline(entry: LedgerEntry): string {
  if (entry.action === 'member_role_changed') return 'A person’s role';
  if (entry.action === 'team_member_removed') return 'A person’s access, withdrawn';
  if (entry.action === 'vendor_terms_changed') {
    return entry.subject ? `${entry.subject} — terms` : 'Vendor terms';
  }
  if (entry.action === 'approval_threshold_changed') {
    return entry.subject ? `Approval rule: ${entry.subject}` : 'An approval rule';
  }
  if (entry.action === 'reporting_currency_changed') return 'The money this house reports in';
  if (entry.action === 'feature_flag_changed') {
    return entry.subject ? `Feature: ${entry.subject}` : 'A feature switch';
  }
  return entry.action.replace(/_/g, ' ');
}

function Entry({ entry }: { entry: LedgerEntry }) {
  const grave = isGrave(entry);
  const fields = Object.entries(entry.fields);
  return (
    <li data-grave={grave || undefined}>
      <span className="st-ledger__when" title={fmtExact(entry.occurredAt)}>
        {entry.occurredAt ? fmtWhen(entry.occurredAt) : EM}
      </span>
      <div>
        <p className="st-ledger__what">
          {grave && <AlertTriangle size={14} aria-hidden />}
          {headline(entry)}
        </p>
        {fields.length === 0 ? (
          <p>{EM} the row carries no before-and-after, so what moved is not recorded.</p>
        ) : (
          <ul>
            {fields.map(([key, change]) => (
              <li key={key}>
                <span>{fieldName(key)}</span> <s>{readable(change.from)}</s> <span aria-hidden>→</span>{' '}
                <strong>{readable(change.to)}</strong>
              </li>
            ))}
          </ul>
        )}
        <p>
          {entry.actor.name ??
            entry.actor.email ??
            (entry.actor.userId
              ? 'an account that can no longer be named'
              : 'nobody was recorded')}
        </p>
      </div>
    </li>
  );
}


/** `orderCutoffTime` and `order_cutoff_time` both read "Order cutoff time". */
function fieldName(key: string): string {
  const words = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The newest changes, before anyone asks for the rest. */
const FIRST = 6;

export function LedgerSection({ data }: { data: SettingsNextData }) {
  const [all, setAll] = useState(false);
  return (
    <Register<LedgerRegister> remote={data.ledger} name="the settings record" rows={7} rowHeight={104}>
      {(reg) => (
        <div>
          {!reg.readable ? (
            <p role="alert" className="st-failed">
              The record could not be read — {reg.reason}. Nothing below is
              claimed; this is not a house where nothing has changed.
            </p>
          ) : null}
          {reg.readable && (
            <Micro tone="seal">
              {reg.entries.length === 0
                ? 'No change recorded yet'
                : `${reg.entries.length} change${reg.entries.length === 1 ? '' : 's'}${
                    reg.oldestAt ? ` · oldest ${fmtWhen(reg.oldestAt)}` : ''
                  }`}
            </Micro>
          )}

          {reg.readable && reg.entries.length === 0 ? (
            <Note role="status">
              Nothing has been changed on this restaurant since recording began.
              The log itself answered; it is empty, not unreadable.
            </Note>
          ) : (
            <ul className="st-ledger">
              {(all ? reg.entries : reg.entries.slice(0, FIRST)).map((e) => (
                <Entry key={e.id} entry={e} />
              ))}
            </ul>
          )}
          {!all && reg.entries.length > FIRST && (
            <div className="st-acts"><Action onClick={() => setAll(true)}>Show all {reg.entries.length}</Action></div>
          )}

          <About label="What this record covers">
            <p>
              Every line ends at a person, filed as the change is saved. Nothing on this page can edit or delete one,
              including the person who made it.
            </p>
            <p>
              Recording began on <strong>{reg.recordingSince}</strong>. Anything changed before that left no row and
              cannot be recovered, so an empty list is not evidence that nobody changed anything.
            </p>
            <p>A change made in one of these eight is not logged here yet, so a quiet log does not mean nothing changed in them:</p>
            <ul>
              {NOT_YET_FILED.map((r) => <li key={r.id}>{r.label}, {r.hint}</li>)}
            </ul>
          </About>
        </div>
      )}
    </Register>
  );
}

export default LedgerSection;
