/**
 * Register 06 — Approval thresholds.
 *
 * The founder's line for the sketch: *"The hold-to-approve ceremony exists and
 * has no policy behind it — this is the policy."* Measured, that is exactly
 * right: `ProcurementService.approveOrder`
 * (`apps/api-gateway/src/procurement/procurement.service.ts:1438-1460`) writes
 * `status`, `approved_at` and `approved_by` without reading a role or an
 * amount, and `POST /procurement/orders/:id/approve`
 * (`procurement.controller.ts:283`) carries `JwtAuthGuard` and nothing else. So
 * anyone who can reach the endpoint can seal any amount, and `/orders`'
 * `HoldToApprove` (`pages/orders/next/LedgerRow.tsx:227`) renders for every
 * pending row.
 *
 * THE HONESTY PROBLEM THIS REGISTER HAD TO SOLVE. A settings page that let a
 * manager set a ceiling, and did not say that nothing reads it, would be worse
 * than the blank page it replaces: it would be
 * [[absence-reported-as-health]] pointed at money — an owner believing a
 * control is holding while every order goes through untouched. So the banner at
 * the top of this register is not a caveat, it is the register's first
 * sentence, it names the exact file and line where enforcement has to land, and
 * it is rendered from `enforcement.enforcedBy` being EMPTY rather than from a
 * hard-coded string — the day something reads these rows, that array is what
 * changes.
 *
 * WHAT MAKES IT WORTH SETTING ANYWAY. Every threshold shows how often it WOULD
 * have fired over this restaurant's own orders in the last year. A ceiling of
 * 15,000 means something completely different in a house that places four
 * orders a month and one that places four hundred, and no other surface in the
 * product would ever tell them which they are.
 */

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { About, Action, Choice, Note, Register, Row, SaveFailure, Toggle, fieldStyle } from './SectionKit';
import { EM, SANS } from './st-format';
import { formatMoney } from '@/lib/currency';
import type {
  ApprovalRule,
  SettingsNextData,
  ThresholdRow,
  ThresholdsRegister,
} from './useSettingsNextData';

/**
 * The three rules, in the order they are read.
 *
 * A descriptor list, not a table of rows: it names and explains the closed set
 * the database's own CHECK constraint already enforces
 * (`restaurant_approval_thresholds_rule_check`), and asserts nothing about any
 * house. The numbers all come from the server.
 */
const RULES: Array<{
  id: ApprovalRule;
  label: string;
  description: string;
  hint: string;
  kind: 'amount' | 'always' | 'percent';
}> = [
  {
    id: 'manager_ceiling',
    label: 'A manager may seal an order up to',
    description:
      'Above this, the order waits for an owner. The manager still writes it and still sees the price — a threshold that hid the number would only teach people to split an order in two.',
    hint: 'The amount, in this house’s own currency.',
    kind: 'amount',
  },
  {
    id: 'new_vendor',
    label: 'The first order to a vendor',
    description:
      'At any amount. The house has no price history to judge a first order against, which is the same reason the reply engine holds a draft from a sender it has never seen.',
    hint: 'Fires on the first order this restaurant has placed with that vendor.',
    kind: 'always',
  },
  {
    id: 'price_jump',
    label: 'A price above what the house last paid',
    description:
      'Compared against the last price paid for the same item. A quiet ten percent every quarter is the increase nobody argues with and everybody pays.',
    hint: 'How far above, in percent.',
    kind: 'percent',
  },
];

function findRow(reg: ThresholdsRegister, rule: ApprovalRule): ThresholdRow | undefined {
  return reg.thresholds.find((t) => t.rule === rule);
}

function Retrospective({ reg, rule }: { reg: ThresholdsRegister; rule: ApprovalRule }) {
  if (!reg.retrospective.readable) {
    return (
      <p style={{ fontFamily: SANS, fontSize: 13, lineHeight: 1.5, color: 'var(--ink-4)', margin: '5px 0 0' }}>
        {EM} the order ledger could not be read, so this cannot say how often the
        rule would have fired — {reg.retrospective.reason}.
      </p>
    );
  }
  const count = reg.retrospective.counts.find((c) => c.rule === rule);
  if (!count || count.tested === 0) {
    return (
      <p style={{ fontFamily: SANS, fontSize: 13, lineHeight: 1.5, color: 'var(--ink-4)', margin: '5px 0 0' }}>
        {EM} no order in the last {reg.retrospective.windowDays} days could be tested
        against this rule, so there is nothing to count.
      </p>
    );
  }
  return (
    <p style={{ fontFamily: SANS, fontSize: 13, lineHeight: 1.5, color: 'var(--ink-2)', margin: '5px 0 0' }}>
      <span style={{ fontFamily: SANS, fontVariantNumeric: 'tabular-nums', color: 'var(--seal-deep)', fontWeight: 600 }}>
        {count.wouldHaveFired} of {count.tested}
      </span>{' '}
      orders in the last {reg.retrospective.windowDays} days would have waited.
    </p>
  );
}

function RuleEditor({
  spec,
  row,
  currency,
  canManage,
  onSave,
}: {
  spec: (typeof RULES)[number];
  row: ThresholdRow | undefined;
  currency: string | null;
  /**
   * Owner or manager at this restaurant (ADR 0116). The server refuses either
   * way — `SettingsController.setApprovalThreshold` calls
   * `assertCanManageRestaurant` — so this is a courtesy, not the rule, and it
   * is written that way: the controls are DISABLED with the reason beside
   * them, never removed. A control that disappears leaves a person unable to
   * tell a missing feature from a permission they do not have.
   */
  canManage: boolean;
  onSave: (next: { enabled: boolean; amountLimit: number | null; percentLimit: number | null; requiredRole: 'owner' | 'manager' }) => Promise<boolean>;
}) {
  const [amount, setAmount] = useState(
    row?.amountLimit === null || row?.amountLimit === undefined ? '' : String(row.amountLimit),
  );
  const [percent, setPercent] = useState(
    row?.percentLimit === null || row?.percentLimit === undefined ? '' : String(row.percentLimit),
  );
  const [role, setRole] = useState<'owner' | 'manager'>(row?.requiredRole ?? 'owner');

  const needsNumber = spec.kind === 'amount' || spec.kind === 'percent';
  const numberText = spec.kind === 'amount' ? amount : percent;
  const numberMissing = needsNumber && numberText.trim() === '';

  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
      {needsNumber && (
        <label style={{ display: 'block' }}>
          <span
            style={{
              display: 'block', fontFamily: SANS, fontSize: 13, fontWeight: 600,   color: 'var(--ink-4)', marginBottom: 3,
            }}
          >
            {spec.kind === 'amount' && currency ? `Amount in ${currency}` : spec.hint}
          </span>
          <input
            type="number"
            min={0}
            inputMode="decimal"
            value={numberText}
            onChange={(e) =>
              spec.kind === 'amount' ? setAmount(e.target.value) : setPercent(e.target.value)
            }
            disabled={!canManage}
            style={{ ...fieldStyle, width: 130, opacity: canManage ? 1 : 0.5 }}
          />
        </label>
      )}
      <Choice<'owner' | 'manager'>
        value={role}
        onChange={setRole}
        disabled={!canManage}
        label="Who has to sign"
        options={[
          { value: 'owner', label: 'An owner' },
          { value: 'manager', label: 'A manager' },
        ]}
      />
      <Action
        busy="Recording…"
        done="Recorded"
        disabled={numberMissing || !canManage}
        run={() =>
          onSave({
            enabled: row?.enabled ?? true,
            amountLimit: spec.kind === 'amount' && amount.trim() !== '' ? Number(amount) : null,
            percentLimit: spec.kind === 'percent' && percent.trim() !== '' ? Number(percent) : null,
            requiredRole: role,
          })
        }
      >
        {row ? 'Change it' : 'Set it'}
      </Action>
      {numberMissing && canManage && (
        <span style={{ fontFamily: SANS, fontSize: 13, color: 'var(--ink-4)' }}>
          A rule with no number cannot fire, so it cannot be set.
        </span>
      )}
      {!canManage && (
        <span style={{ fontFamily: SANS, fontSize: 13, lineHeight: 1.5, color: 'var(--ink-4)', maxWidth: 340 }} role="status">
          Only an owner or a manager of this restaurant may set a threshold.
        </span>
      )}
    </div>
  );
}

export function ThresholdsSection({ data }: { data: SettingsNextData }) {
  const read = data.houseCurrency;
  const currency = read.data?.readable ? read.data.code : null;
  // Only a read that answered with no code is a house with no currency (ADR 0020).
  const unnamed =
    read.status === 'idle' || read.status === 'loading'
      ? ''
      : read.status === 'ok' && read.data?.readable
        ? ', no currency recorded,'
        : ', currency could not be read,';
  return (
    <Register<ThresholdsRegister> remote={data.thresholds} name="the approval thresholds" rows={4} rowHeight={200}>
      {(reg) => (
        <div>
          {/* The register's first sentence, rendered from the measurement. */}
          <p role="status" className="st-note">
            <span>
              {reg.enforcement.enforcedBy.length === 0 ? (
                <>
                  {/* The gateway's `enforcement.note` and `wouldBeEnforcedAt`
                      name code (approval-thresholds.service.ts ENFORCED_AT);
                      the page says it in the house's words (reports lane r3). */}
                  <strong>Nothing stops an order yet.</strong> These rules are
                  recorded, and nothing checks them before an order is sealed.
                </>
              ) : (
                <>
                  {/* `enforcedBy` lists the code paths (procurement.service.ts
                      approveOrder → assertApprovalAllowed); the house reads
                      what they do. */}
                  <strong>Enforced.</strong> Every order is checked against
                  these rules before it can be sealed.
                </>
              )}
            </span>
          </p>

          {!reg.readable && (
            <p
              role="alert"
              className="st-failed"
            >
              The policy could not be read — {reg.reason}. This is not a house
              with no policy; it is a register we could not open.
            </p>
          )}

          {reg.readable && reg.policyEmpty && (
            <Note role="status">
              No rule is set. That is not the same as choosing &ldquo;anyone, any amount&rdquo;: nobody has decided yet.
            </Note>
          )}

          {RULES.map((spec) => {
            const row = findRow(reg, spec.id);
            return (
              <Row
                key={spec.id}
                label={spec.label}
                say={row
                  ? row.enabled
                    ? describe(spec.kind, row, currency, unnamed)
                    : `${describe(spec.kind, row, currency, unnamed)} — switched off, and the number is kept`
                  : `${EM} not set`}
                consequence={spec.description}
                provenance={
                  row
                    ? {
                        kept: 'restaurant',
                        when: row.updatedAt,
                        whenUnknown: 'the rule carries no date, which should be impossible',
                        verb: row.setBy?.name ? `set by ${row.setBy.name}` : 'set',
                        // settings/approval-thresholds.ts:135
                        readBy: 'the approval check on every order',
                      }
                    : undefined
                }
                control={
                  row ? (
                    <Toggle
                      checked={row.enabled}
                      label={`${spec.label} — in force`}
                      disabled={!data.canManage}
                      busy={data.writer.busy === `threshold:${spec.id}`}
                      onChange={(next) =>
                        void data.saveThreshold(spec.id, {
                          enabled: next,
                          amountLimit: row.amountLimit,
                          percentLimit: row.percentLimit,
                          requiredRole: row.requiredRole,
                        })
                      }
                    />
                  ) : undefined
                }
              >
                <Retrospective reg={reg} rule={spec.id} />
                <RuleEditor
                  spec={spec}
                  currency={currency}
                  row={row}
                  canManage={data.canManage}
                  onSave={(next) => data.saveThreshold(spec.id, next)}
                />
              </Row>
            );
          })}

          <SaveFailure
            failed={data.writer.failed?.key.startsWith('threshold:') ? data.writer.failed : null}
            what="Nothing was recorded; the rule stands as it was."
          />
          <About label="More about these limits">
          <p>
            An order sealed by someone a rule ranks too low is held for approval, with the rule and the number said in
            words, and the refusal is kept in the house&rsquo;s log.
          </p>
          <Row
            label="A per-vendor override"
            consequence="Would let one trusted vendor sit above the house ceiling, or one troublesome vendor below it. Ottimate calls this a vendor-based policy and lists it beside amount and role."
            control={
              <span className="st-fixed">no switch</span>
            }
          >
            <p style={{ fontFamily: SANS, fontSize: 13, lineHeight: 1.5, color: 'var(--ink-4)', margin: '5px 0 0' }}>
              {/* The rule set is closed by the database constraint
                  restaurant_approval_thresholds_rule_check. */}
              No switch: these are the only rules the house can record. A rule
              per vendor would need a figure for each vendor and something that
              reads it, and neither exists yet, so no control is drawn for it.
            </p>
          </Row>


          <p>{reg.retrospective.caveat}</p>
          <p>
            Read this beside <Link to="/settings?tab=features">Features</Link>, which carries the switch that lets an AI
            email a vendor with nobody reading it. Both are kept in What changed here.
          </p>
          </About>
        </div>
      )}
    </Register>
  );
}

function describe(kind: 'amount' | 'always' | 'percent', row: ThresholdRow, currency: string | null, unnamed: string): string {
  const who = row.requiredRole === 'owner' ? 'an owner' : 'a manager';
  if (kind === 'amount') {
    return row.amountLimit === null
      ? `${EM} no amount is recorded`
      : `over ${currency ? formatMoney(row.amountLimit, currency) : `${row.amountLimit.toLocaleString('en-GB')}${unnamed}`} — ${who} must sign`;
  }
  if (kind === 'percent') {
    return row.percentLimit === null
      ? `${EM} no percentage is recorded`
      : `over ${row.percentLimit}% above the last price — ${who} must sign`;
  }
  return `always — ${who} must sign`;
}

export default ThresholdsSection;
