/**
 * What vendors actually paid back, and what is still out.
 *
 * `recovered` is only money a credit memo evidences; money asked for is shown
 * apart and never added in. Each currency stands alone (`byCurrency`) and
 * nothing converts. A house with no claim is told so in words, never "0", and
 * the ≥ is drawn only when the server did not read every claim.
 */

import { fmtMoney } from '@/lib/mudavym/format';
import { Why } from '@/components/mudavym/Why';
import { claimCurrencyCode, type RecoveryFigures } from '@/services/api/credits';
import { Figure } from '@/components/mudavym/Figure';
import { PressAct } from './PressAct';
import { GE } from './rc-format';
import { SERVER_WINDOWS, type RecoveryData, type RecoveryTrend } from './useReceivingNextData';

function Fact({ label, value, hint, title }: { label: string; value: string; hint: string; title?: string }) {
  return (
    <div title={title}>
      <p>{label}</p>
      <p className="rcv-strong" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </p>
      <p className="rcv__cap">{hint}</p>
    </div>
  );
}

/** One group's money: its own code, the floor marker only when the window filled. */
function moneyIn(code: string | null, floor: string) {
  return (n: number) => `${floor}${fmtMoney(n, code)}`;
}

function trendLine(t: RecoveryTrend, floor: string) {
  const money = moneyIn(t.currency, floor);
  const delta = t.thisMonth - t.lastMonth;
  return (
    <>
      this month {money(t.thisMonth)} · last month {money(t.lastMonth)}
      {delta !== 0 && (
        <span style={{ color: 'var(--seal-deep)' }}>
          {' '}
          ({delta > 0 ? '+' : '−'}
          {fmtMoney(Math.abs(delta), t.currency)})
        </span>
      )}
    </>
  );
}

export function RcOwnerLedger({ data }: { data: RecoveryData }) {
  const {
    stats,
    trend,
    trendIsError,
    trendFailure,
    statsAtFloor,
    trendAtFloor,
    hasData,
    isError,
    failure,
    refetch,
  } = data;
  const settlement =
    stats?.settlementRate == null ? null : Math.round(stats.settlementRate * 100);
  const floor = statsAtFloor ? GE : '';
  const trendFloor = trendAtFloor ? GE : '';

  // One group per currency the claims carry. A gateway older than
  // `byCurrency` sends the combined figures only, and their currency is not
  // stated, so they print as "not recorded" rather than borrowing a symbol.
  // The gateway keys claims with no currency "UNRECORDED"; that key is read
  // back as null here so neither the header nor the money prints it as a code.
  const groups: Array<{ key: string; code: string | null; figures: RecoveryFigures }> | null =
    stats
      ? stats.byCurrency
        ? Object.entries(stats.byCurrency).map(([key, figures]) => ({
            key,
            code: claimCurrencyCode(key),
            figures,
          }))
        : [{ key: '', code: null, figures: stats }]
      : null;
  const noClaim = groups !== null && groups.length === 0;

  const statsFloorNote = statsAtFloor
    ? stats?.capped
      ? `At least this much. Mudavym read the first ${SERVER_WINDOWS.RECOVERY_STATS.toLocaleString()} claims and stopped, so a house past that has claims outside the figure.`
      : `At least this much. Mudavym did not say whether it read every claim (it reads at most ${SERVER_WINDOWS.RECOVERY_STATS.toLocaleString()}).`
    : undefined;

  return (
    <section aria-label="Money recovered from vendors">
      <div className="rcv__top">
        <h2>Paid back by vendors</h2>
      </div>

      {!hasData && !isError && <div className="rcv-ghost" role="status" aria-busy="true" aria-label="Reading the claims" />}

      {isError && (
        <p role="alert" className="rcv-note rcv-note--warn">
          {failure?.forbidden
            ? 'This account is not permitted to see recovered money. The figure is unknown, not zero. '
            : 'The figure could not be loaded: it is unknown, not zero. '}
          <span className="rcv__cap">
            {failure?.status === null ? 'no status' : `HTTP ${failure?.status}`} · {failure?.message}
          </span>
          {!failure?.forbidden && (
            <span className="rcv-acts">
              <PressAct className="rcv-btn" onAct={refetch} doneLabel="Read">
                Try again
              </PressAct>
            </span>
          )}
        </p>
      )}

      {noClaim && (
        <div className="rcv-empty">
          <h3>Nothing yet: no credit claim has been opened at this house</h3>
          <p>What a vendor credits back is counted here.</p>
        </div>
      )}

      {groups !== null && !noClaim && (
        <div className="rcv__stack" style={{ gap: 24 }}>
          <div>
            <p className="rcv-won__all">
              {groups.map((g) => (
                <Figure key={g.key} value={g.figures.recovered} format={moneyIn(g.code, floor)} className="rcv-won" />
              ))}
            </p>
            {trend !== null && trend.length > 0 && (
              <div
                style={{ marginTop: 4, fontVariantNumeric: 'tabular-nums' }}
                title={
                  trendAtFloor
                    ? `At least this much. The settled-claims list is served oldest-first and capped at ${SERVER_WINDOWS.CREDITS_LIST} rows, so the most recent settlements can fall outside it.`
                    : undefined
                }
              >
                {trend.map((t) => (
                  <p key={t.currency ?? ''}>{trendLine(t, trendFloor)}</p>
                ))}
              </div>
            )}
            {trend !== null && trend.length === 0 && <p style={{ marginTop: 4 }}>No claim has settled yet.</p>}
          </div>

          {stats && stats.selfEvidencedOpen > 0 && (
            <p className="rcv-note">
              <span>
                <strong>{stats.selfEvidencedOpen}</strong> open claim{stats.selfEvidencedOpen === 1 ? ' is' : 's are'}{' '}
                provable from the vendor&apos;s own packing slip. Worth a phone call.
              </span>
            </p>
          )}

          {groups.map((g) => {
            const money = moneyIn(g.code, floor);
            const f = g.figures;
            return (
              <div key={g.key}>
                {groups.length > 1 && (
                  <h3 style={{ marginBottom: 8 }}>Claims in {g.code ?? 'a currency not recorded'}</h3>
                )}
                <div className="rcv-facts">
                  <Fact
                    label="Still owed"
                    title={statsFloorNote}
                    value={money(f.outstanding)}
                    hint={`${floor}${f.openClaims} open claim${f.openClaims === 1 ? '' : 's'}${
                      f.oldestOpenDays != null
                        ? `, oldest ${f.oldestOpenDays} day${f.oldestOpenDays === 1 ? '' : 's'}`
                        : ''
                    }`}
                  />
                  <Fact label="Promised" title={statsFloorNote} value={money(f.promised)} hint="Their word, no memo yet" />
                  <Fact label="They refused" title={statsFloorNote} value={money(f.rejected)} hint="Asked for and turned down" />
                </div>
              </div>
            );
          })}

          {stats && stats.recovered === 0 && stats.openClaims === 0 && (
            <p>No discrepancies found yet. This fills in as deliveries are matched against their invoices.</p>
          )}
        </div>
      )}

      {/* From its own read, so its failure is said apart and the headline stands. */}
      {trendIsError && (
        <p role="alert" className="rcv-note" style={{ marginTop: 16 }}>
          {trendFailure?.forbidden
            ? 'This account is not permitted to read the settled-claims list, so the monthly trend is unknown, not zero.'
            : 'The settled-claims list did not load, so the monthly trend is unknown: not zero, and not "nothing settled".'}{' '}
          <span className="rcv__cap">
            {trendFailure?.status === null ? 'no status' : `HTTP ${trendFailure?.status}`} · {trendFailure?.message}
          </span>
        </p>
      )}

      {groups !== null && !noClaim && (
        <div style={{ marginTop: 8 }}>
          <p>
            {settlement == null
              ? 'No claim has resolved yet, so there is no settlement rate.'
              : `${settlement}% of resolved claims settled`}
          </p>
          <Why label="What counts as paid back">
            Only credit memos a vendor actually issued. Money asked for is not counted. Each currency is kept apart;
            nothing is converted. The settled share is credited claims over everything credited or refused, not a
            property of the refusals above.
          </Why>
        </div>
      )}
    </section>
  );
}

export default RcOwnerLedger;
