/**
 * The sighting sheet — one row on the register, in full.
 *
 * ADR 0160 §112. The row's paper is already on the record without a click
 * (`PaperTrail`, fork 6: "Always on the record, loaded fresh"); this sheet
 * adds what the trail line has no room for — the verdict, the bottle
 * identity, and that identity's decisions and pending candidate. It only
 * exists in the tree while a row is open (`VendorPricesNext` mounts it
 * conditionally), and its identity panel fetches nothing until then
 * (`useSightingIdentity`'s `enabled`) — closing the sheet drops the query
 * (`gcTime: 0` on both reads), reopening it fetches fresh, never from a
 * cache the founder ruled out.
 *
 * ADR 0149 answer 17, the founder in session: "A new nullable
 * deciding-house column; the person's name and undo only inside that
 * house." `IdentityDecision.personShown`/`decidedIn`/`undoRefusal` (from
 * `identity.service.ts#presentDecision`) are read here exactly as the
 * gateway sent them — never re-derived, never defaulted to "shown".
 */

import type { ReactNode } from 'react'
import { ActButton } from '../../../components/mudavym'
import { Sheet } from '../../../components/mudavym/Sheet'
import { useAuth } from '../../../contexts/AuthContext'
import type { VendorObservationRow } from '../../../services/api/vendorIntel'
import './vendor-prices.css'
import { candidateMethodLabel, EM, SANS, dateWords } from './vp-format'
import { provenanceOf } from './vp-register'
import { ProvenanceList } from './ProvenanceList'
import { useDecideCandidate, useSightingIdentity, useUndoDecision, type ProductRef } from './useVendorPricesNextData'

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-1.5" style={{ fontFamily: SANS }}>
      <dt style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>{label}</dt>
      <dd style={{ margin: 0, fontSize: 14, color: 'var(--ink-1, #211C16)', textAlign: 'right', maxWidth: '65%' }}>
        {value}
      </dd>
    </div>
  )
}

/** The evidence a candidate carries — field-by-field agreement, e.g.
 * `{ producer: "agreed", name: "agreed", size: "unstated" }` — printed
 * plainly so a person decides on evidence, not a bare percent (ADR 0113). */
function evidenceWords(evidence: Record<string, unknown>): string {
  const entries = Object.entries(evidence)
  if (entries.length === 0) return 'no evidence fields recorded'
  return entries.map(([k, v]) => `${k}: ${String(v)}`).join(' · ')
}

export function SightingSheet({
  row,
  productName,
  productRef,
  onClose,
}: {
  row: VendorObservationRow
  productName: string | null
  productRef: ProductRef | null
  onClose: () => void
}) {
  const prov = provenanceOf(row)
  const { activeRole } = useAuth()
  const canUndo = activeRole === 'owner' || activeRole === 'manager'
  const { decisions, candidates } = useSightingIdentity(row.identityId, true)
  const decide = useDecideCandidate(row.identityId, productRef)
  const undo = useUndoDecision(row.identityId)
  const decided = (id: string, as: 'confirmed' | 'rejected') =>
    decide.variables?.candidateId !== id || decide.variables.decision !== as ? 'idle' : decide.isPending ? 'busy' : decide.isError ? 'failed' : 'idle'

  return (
    <Sheet
      open
      onClose={onClose}
      label={`Sighting — ${prov.eyebrow}`}
      eyebrow={prov.eyebrow}
      title={productName ?? 'Product not named on the row'}
    >
      <div className="vp-sheet px-4 py-4" style={{ fontFamily: SANS }}>
        <p style={{ fontSize: 14, color: 'var(--ink-2, #4F473C)', margin: '0 0 12px' }}>{prov.what}</p>

        <Row label="Vendor" value={prov.vendor} />
        <Row label="As quoted" value={<span style={{ fontVariantNumeric: 'tabular-nums' }}>{prov.asQuoted}</span>} />
        <Row label="Seen" value={prov.when} />
        <Row label="Verdict" value={prov.verdict} />
        <Row label="Bottle" value={prov.identityWords} />
        {prov.note && <Row label="Note" value={prov.note} />}

        <div style={{ margin: '14px 0', borderTop: '1px solid var(--paper-2, #EAE4D8)' }} />

        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-4, #665D50)', marginBottom: 6 }}>
          Paper
        </div>
        {prov.paper && (
          <p style={{ fontSize: 14, margin: '0 0 4px' }}>
            {prov.paper === 'landed' ? 'Landed — a verified receipt.' : 'Agreed — a confirmed order, not yet landed.'}
          </p>
        )}
        {prov.orderId && (
          <p style={{ fontSize: 14, margin: '0 0 4px' }}>
            <a href={`/receiving/${prov.orderId}/door`} style={{ color: 'var(--seal-deep, #14515C)' }}>
              Open the order and its receipt
            </a>
          </p>
        )}
        {prov.sourceUrl && (
          <p style={{ fontSize: 14, margin: '0 0 4px', wordBreak: 'break-all' }}>
            <a href={prov.sourceUrl} target="_blank" rel="noreferrer" style={{ color: 'var(--seal-deep, #14515C)' }}>
              Open the source
            </a>
          </p>
        )}
        {prov.unlinked && (
          <p style={{ fontSize: 14, color: 'var(--ink-4, #665D50)', margin: 0 }}>{prov.unlinked}</p>
        )}
        {!prov.orderId && !prov.sourceUrl && !prov.unlinked && !prov.paper && prov.lines.length === 0 && (
          <p style={{ fontSize: 14, color: 'var(--ink-4, #665D50)', margin: 0 }}>No paper attached. This row has nothing to open.</p>
        )}
        {/* Fork 6(a): the paper, its line, the message and the person, read
            fresh by the gateway when this record opened. */}
        <div style={{ marginTop: 6 }}>
          <ProvenanceList lines={prov.lines} />
        </div>

        {row.identityId && (
          <>
            <div style={{ margin: '14px 0', borderTop: '1px solid var(--paper-2, #EAE4D8)' }} />
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-4, #665D50)', marginBottom: 6 }}>
              Identity decisions on this bottle
            </div>
            {decisions.isError ? (
              <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
                Could not be read ({(decisions.error as { message?: string } | null)?.message ?? 'no reason given'}). Unknown, not "no decisions".{' '}
                <button
                  type="button"
                  onClick={() => decisions.refetch()}
                  style={{ fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline' }}
                >
                  Try again
                </button>
              </p>
            ) : decisions.isLoading ? (
              <p style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>Reading the log…</p>
            ) : decisions.data && decisions.data.items.length > 0 ? (
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gap: 6 }}>
                {decisions.data.items.map((d) => {
                  const offerUndo = canUndo && d.decidedIn === 'this_house' && d.undoRefusal === null && d.action !== 'undone'
                  return (
                    <li key={d.id} style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
                      <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: 12, color: 'var(--ink-4, #665D50)' }}>
                        {dateWords(d.decidedAt)}
                      </span>{' '}
                      {d.personShown ? (
                        <>— {d.action} by {d.decidedByLabel} ({d.decidedByRole})</>
                      ) : (
                        <>— {d.action} by another house, outcome shared</>
                      )}
                      {d.note ? <span style={{ color: 'var(--ink-4, #665D50)' }}> — "{d.note}"</span> : null}
                      {offerUndo && (
                        <ActButton
                          tone="none"
                          state={undo.variables?.decisionId !== d.id ? 'idle' : undo.isPending ? 'busy' : undo.isError ? 'failed' : 'idle'}
                          failedLabel="Not undone"
                          disabled={undo.isPending && undo.variables?.decisionId !== d.id}
                          onClick={() => undo.mutate({ decisionId: d.id })}
                          style={{
                            marginLeft: 8,
                            fontSize: 12,
                            fontWeight: 600,
                            color: 'var(--ink-2, #4F473C)',
                            background: 'none',
                            border: 'none',
                            padding: 0,
                            cursor: undo.isPending ? 'default' : 'pointer',
                            textDecoration: 'underline',
                          }}
                        >
                          Undo
                        </ActButton>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>No decision has been taken on this bottle yet.</p>
            )}
            {undo.isError && (
              <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', marginTop: 4 }}>The decision was not undone — try again.</p>
            )}

            {candidates.isError ? (
              <div style={{ marginTop: 10 }}>
                <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)' }}>
                  The waiting queue could not be read ({(candidates.error as { message?: string } | null)?.message ?? 'no reason given'}). Unknown, not "nothing waiting".{' '}
                  <button
                    type="button"
                    onClick={() => candidates.refetch()}
                    style={{ fontSize: 12, fontWeight: 600, color: 'var(--seal-deep, #14515C)', background: 'none', border: 'none', padding: 0, cursor: 'pointer', textDecoration: 'underline' }}
                  >
                    Try again
                  </button>
                </p>
              </div>
            ) : candidates.data && candidates.data.items.length > 0 ? (
              <div style={{ marginTop: 10 }}>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ink-4, #665D50)', marginBottom: 6 }}>
                  Waiting for a person
                </div>
                {candidates.data.items.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--paper-2, #EAE4D8)',
                      fontSize: 12,
                      marginBottom: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                      <span>
                        {Math.round(c.confidence * 100)}% match — {candidateMethodLabel(c.method)}, proposed {dateWords(c.createdAt)}
                      </span>
                    </div>
                    <span style={{ color: 'var(--ink-4, #665D50)', fontSize: 12 }}>{evidenceWords(c.evidence)}</span>
                    <span style={{ display: 'flex', gap: 6 }}>
                      <ActButton
                        tone="none"
                        state={decided(c.id, 'confirmed')}
                        failedLabel="Not recorded"
                        disabled={decide.isPending && decided(c.id, 'confirmed') !== 'busy'}
                        onClick={() => decide.mutate({ candidateId: c.id, decision: 'confirmed' })}
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          padding: '4px 10px',
                          borderRadius: 6,
                          border: '1px solid var(--seal-ring, rgba(26,94,107,.32))',
                          background: 'transparent',
                          color: 'var(--seal-deep, #14515C)',
                          cursor: decide.isPending ? 'default' : 'pointer',
                        }}
                      >
                        Confirm
                      </ActButton>
                      <ActButton
                        tone="none"
                        state={decided(c.id, 'rejected')}
                        failedLabel="Not recorded"
                        disabled={decide.isPending && decided(c.id, 'rejected') !== 'busy'}
                        onClick={() => decide.mutate({ candidateId: c.id, decision: 'rejected' })}
                        style={{
                          fontSize: 12,
                          padding: '4px 10px',
                          borderRadius: 6,
                          border: '1px solid var(--paper-2, #EAE4D8)',
                          background: 'transparent',
                          color: 'var(--ink-2, #4F473C)',
                          cursor: decide.isPending ? 'default' : 'pointer',
                        }}
                      >
                        It is something else
                      </ActButton>
                    </span>
                  </div>
                ))}
                {decide.isError && (
                  <p style={{ fontSize: 12, color: 'var(--ink-2, #4F473C)', marginTop: 6 }}>
                    The decision was not recorded — try again.
                  </p>
                )}
              </div>
            ) : null}
          </>
        )}

        {!row.identityId && (
          <p style={{ fontSize: 12, color: 'var(--ink-4, #665D50)', marginTop: 6 }}>{EM} no confirmed identity — nothing to decide yet.</p>
        )}
      </div>
    </Sheet>
  )
}
