/**
 * "Add a price you were quoted" — the register's one reliable producer
 * (page note §10: three writers exist in the whole repo, and this is the
 * only one that runs today).
 *
 * Currency is fork 2(c) (ADR 0160 §112, README `354-383`, accepted by the
 * founder's blanket "I agree… in the other things"): "the vendor's usual
 * currency where stated, else required." Typing a vendor name that matches
 * an existing provider (the datalist below) reads that provider's own
 * `GET /providers/:id/usual-currency`; a stated one fills the field as a
 * DEFAULT the moment it arrives, never overwriting a value the person has
 * already typed. A vendor with no matching provider, or a provider with no
 * stated currency, falls back to the honest floor this form always had:
 * required, no default, never a guess.
 *
 * Fork 6(a) (ADR 0160 §112, founder 2026-09-18 "full provenance ... in the
 * FIRST build"; 2026-09-25 item 30: before the flag goes live for any house):
 * the ATTACH-A-PAPER step uploads the file through the house's one document
 * door (`POST /procurement/documents`, `attachPaper`) and records the price
 * with the id it returns; and, once the vendor is one of this house's rows,
 * the form offers this house's recent messages with them and their contacts,
 * so a price names the message and the person it came from. A failed upload
 * records nothing — a price is never saved as "with this paper" when the
 * paper did not arrive.
 *
 * The vendor field itself stays free text on purpose (`ManualObservationDto`:
 * "the vendor who quoted a price is frequently one we have no row for yet,
 * and refusing the observation until the vendor is onboarded loses the
 * information entirely") — the datalist is a convenience over that, not a
 * replacement for it.
 */

import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { ActButton } from '../../../components/mudavym'
import { Panel } from '../../../components/mudavym/Sheet'
import { useAuth } from '../../../contexts/AuthContext'
import { useProviders } from '../../../hooks/queries/useProviderQueries'
import { PaperAlreadyOnFileError, apiErrorMessage, attachPaper, type ManualObservationInput } from '../../../services/api/vendorIntel'
import { SCAN_ACCEPT, resolveMimeType } from '../../../lib/uploadAccept'
import './vendor-prices.css'
import { COMMON_CURRENCIES, HAND_SOURCES, SANS, dateWords } from './vp-format'
import { useObservationSources, useProviderUsualCurrency, useRecordPrice } from './useVendorPricesNextData'

/** File to bare base64 (no data: prefix, which the document door does not want). */
function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result)
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

const inputStyle: CSSProperties = {
  width: '100%',
  fontFamily: SANS,
  fontSize: 14,
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid var(--paper-2, #EAE4D8)',
  background: 'var(--paper-0, #FFFDF8)',
  color: 'var(--ink-1, #211C16)',
}

const labelStyle: CSSProperties = {
  display: 'block',
  fontSize: 14,
  fontWeight: 600,
  color: 'var(--ink-4, #665D50)',
  marginBottom: 4,
}

export function RecordPriceForm({
  open,
  onClose,
  wineId,
  productName,
}: {
  open: boolean
  onClose: () => void
  wineId: string
  productName: string | null
}) {
  const [sourceType, setSourceType] = useState<ManualObservationInput['sourceType']>('quote')
  const [vendorName, setVendorName] = useState('')
  const [price, setPrice] = useState('')
  const [currency, setCurrency] = useState('')
  // True once the PERSON has typed into the currency field — from then on,
  // an arriving usual-currency default must never overwrite it (fork 2c is
  // a default, not a correction).
  const [currencyTouched, setCurrencyTouched] = useState(false)
  const [packSize, setPackSize] = useState('1')
  const [unitVolumeMl, setUnitVolumeMl] = useState('750')
  const [note, setNote] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  // Fork 6(a): the paper, the message and the person.
  const [paper, setPaper] = useState<File | null>(null)
  const [messageId, setMessageId] = useState('')
  const [contactId, setContactId] = useState('')
  const [attaching, setAttaching] = useState(false)
  const [attachError, setAttachError] = useState<string | null>(null)
  // The attached paper's number is already on file under this vendor: the
  // door stored nothing, so the price waits for the person to choose the
  // paper already on file (or to drop the paper). Never chosen for them.
  const [paperOnFile, setPaperOnFile] = useState<{ documentId: string; docNumber: string } | null>(null)

  const { activeRestaurantId } = useAuth()
  const providersQuery = useProviders(activeRestaurantId ?? '')
  const providers = providersQuery.data ?? []
  const matchedProvider = useMemo(() => {
    const typed = vendorName.trim().toLowerCase()
    if (!typed) return null
    return providers.find((p) => p.name.trim().toLowerCase() === typed) ?? null
  }, [providers, vendorName])
  const usualCurrency = useProviderUsualCurrency(matchedProvider?.id ?? null)
  const sources = useObservationSources(matchedProvider?.id ?? null)

  // A message or person picked for one vendor never rides along to another.
  useEffect(() => {
    setMessageId('')
    setContactId('')
  }, [matchedProvider?.id])

  useEffect(() => {
    if (currencyTouched) return
    // Tracks the CURRENT match, not just the first one — switching from a
    // provider with a stated currency to one with none (or to an unmatched
    // name) clears the field rather than leaving the earlier provider's
    // default behind it, orphaned from the vendor that is actually typed.
    setCurrency(usualCurrency.data?.code ?? '')
  }, [usualCurrency.data?.code, currencyTouched])

  const mutation = useRecordPrice({ kind: 'wine', id: wineId })

  const priceNum = Number(price)
  const packNum = Number(packSize)
  const volNum = Number(unitVolumeMl)
  const working = attaching || mutation.isPending
  const canSubmit =
    Number.isFinite(priceNum) &&
    priceNum > 0 &&
    currency.trim().length > 0 &&
    Number.isFinite(packNum) &&
    packNum > 0 &&
    vendorName.trim().length > 0

  const reset = () => {
    setVendorName('')
    setPrice('')
    setCurrency('')
    setCurrencyTouched(false)
    setPackSize('1')
    setUnitVolumeMl('750')
    setNote('')
    setSourceUrl('')
    setPaper(null)
    setMessageId('')
    setContactId('')
    setAttachError(null)
    setPaperOnFile(null)
    mutation.reset()
  }

  const record = (documentId: string | undefined) =>
    mutation.mutate(
      {
        masterWineId: wineId,
        providerId: matchedProvider?.id,
        vendorName: vendorName.trim(),
        price: priceNum,
        currency: currency.trim().toUpperCase(),
        packSize: packNum,
        unitVolumeMl: Number.isFinite(volNum) && volNum > 0 ? volNum : undefined,
        sourceType,
        sourceUrl: sourceUrl.trim() || undefined,
        note: note.trim() || undefined,
        documentId,
        conversationMessageId: matchedProvider && messageId ? messageId : undefined,
        contactId: matchedProvider && contactId ? contactId : undefined,
      },
      { onSuccess: () => { reset(); onClose() } },
    )

  return (
    <Panel open={open} onClose={onClose} label="Record a price you were quoted" title="Add a price">
      <form
        className="vp-sheet px-4 py-4"
        style={{ display: 'grid', gap: 12 }}
        onSubmit={async (e) => {
          e.preventDefault()
          if (!canSubmit || attaching) return
          setAttachError(null)
          setPaperOnFile(null)
          let documentId: string | undefined
          if (paper) {
            setAttaching(true)
            try {
              const stored = await attachPaper({
                contentBase64: await toBase64(paper),
                filename: paper.name,
                mimeType: resolveMimeType(paper),
                providerId: matchedProvider?.id,
              })
              documentId = stored.documentId
            } catch (err) {
              if (err instanceof PaperAlreadyOnFileError) {
                setAttachError(err.message)
                setPaperOnFile(err.earlier)
              } else {
                setAttachError(apiErrorMessage(err, 'The paper was not stored, so the price was not recorded.'))
              }
              return
            } finally {
              setAttaching(false)
            }
          }
          record(documentId)
        }}
      >
        <p style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-4, #665D50)', margin: 0 }}>
          {productName ?? 'This bottle'} — saved to its price list with the source you pick.
        </p>

        <fieldset style={{ border: 'none', margin: 0, padding: 0 }}>
          <legend style={{ ...labelStyle, padding: 0 }}>Where this came from</legend>
          <div style={{ display: 'grid', gap: 6 }}>
            {HAND_SOURCES.map((s) => (
              // eslint-disable-next-line jsx-a11y/label-has-associated-control -- its words are two spans down
              <label
                key={s.value}
                htmlFor={`vp-source-${s.value}`}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  minHeight: 48,
                  padding: '6px 12px',
                  borderRadius: 8,
                  border: `1px solid ${sourceType === s.value ? 'var(--seal-ring, rgba(26,94,107,.32))' : 'var(--paper-2, #EAE4D8)'}`,
                  fontFamily: SANS,
                  fontSize: 14,
                  cursor: 'pointer',
                }}
              >
                <input
                  id={`vp-source-${s.value}`}
                  type="radio"
                  name="sourceType"
                  value={s.value}
                  checked={sourceType === s.value}
                  onChange={() => setSourceType(s.value)}
                />
                <span>
                  <strong style={{ display: 'block', lineHeight: 1.3 }}>{s.label}</strong>
                  <span style={{ fontSize: 12, color: 'var(--ink-4, #665D50)' }}>{s.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <label style={labelStyle} htmlFor="vp-vendor-name">Vendor</label>
          <input
            id="vp-vendor-name"
            style={inputStyle}
            value={vendorName}
            onChange={(e) => setVendorName(e.target.value)}
            placeholder="Who quoted it"
            list="vp-vendor-list"
            required
          />
          {/* A convenience over the free-text field above, not a
              replacement for it — picking (or exactly typing) a known
              provider's name is what lets the currency below default from
              that provider's own stated usual currency (fork 2c). */}
          <datalist id="vp-vendor-list">
            {providers.map((p) => (
              <option key={p.id} value={p.name} />
            ))}
          </datalist>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label style={labelStyle} htmlFor="vp-price">Price</label>
            <input
              id="vp-price"
              style={{ ...inputStyle, fontVariantNumeric: 'tabular-nums' }}
              type="number"
              step="0.01"
              min="0"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              required
            />
          </div>
          <div>
            <label style={labelStyle} htmlFor="vp-currency">
              Currency{' '}
              <span style={{ color: 'var(--seal-deep, #14515C)' }}>
                {usualCurrency.data?.code && !currencyTouched
                  ? `— defaulted from ${matchedProvider?.name}’s stated currency`
                  : '— required, no default'}
              </span>
            </label>
            <input
              id="vp-currency"
              style={{ ...inputStyle, }}
              value={currency}
              onChange={(e) => {
                setCurrencyTouched(true)
                setCurrency(e.target.value.toUpperCase())
              }}
              placeholder="e.g. USD"
              maxLength={3}
              list="vp-currency-list"
              required
            />
            <datalist id="vp-currency-list">
              {COMMON_CURRENCIES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label style={labelStyle} htmlFor="vp-pack">Pack (bottles)</label>
            <input
              id="vp-pack"
              style={{ ...inputStyle, fontVariantNumeric: 'tabular-nums' }}
              type="number"
              min="1"
              value={packSize}
              onChange={(e) => setPackSize(e.target.value)}
            />
          </div>
          <div>
            <label style={labelStyle} htmlFor="vp-vol">Bottle size (ml)</label>
            <input
              id="vp-vol"
              style={{ ...inputStyle, fontVariantNumeric: 'tabular-nums' }}
              type="number"
              min="1"
              value={unitVolumeMl}
              onChange={(e) => setUnitVolumeMl(e.target.value)}
            />
          </div>
        </div>

        <div>
          {/* Fork 6(a)'s attach-a-paper step (ADR 0160 §112; sketch 112
              README: "an upload plus `document_id` on `POST
              /vendor-intel/observations`"). The file goes through the house's
              document door and the price is recorded with the id it returns. */}
          <label style={labelStyle} htmlFor="vp-paper">Attach the paper, if there is one (a photo or PDF of the invoice, quote or price list)</label>
          <input
            id="vp-paper"
            type="file"
            accept={SCAN_ACCEPT}
            onChange={(e) => {
              setPaper(e.target.files?.[0] ?? null)
              setPaperOnFile(null)
            }}
            style={{ ...inputStyle, padding: '6px 8px' }}
          />
          {paper && (
            <p style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-4, #665D50)', margin: '4px 0 0' }}>
              {paper.name} will be stored with this house's documents and named on the price.
            </p>
          )}
        </div>

        {matchedProvider && (
          <div className="grid grid-cols-1 gap-3">
            {sources.isError ? (
              <p role="status" style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-2, #4F473C)', margin: 0 }}>
                {matchedProvider.name}’s messages and contacts could not be read ({apiErrorMessage(sources.error, 'no reason given')}). The
                price can still be recorded; it will name no message or person.
              </p>
            ) : sources.isLoading ? (
              <p style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-4, #665D50)', margin: 0 }}>
                Reading {matchedProvider.name}’s messages and contacts…
              </p>
            ) : (
              <>
                <div>
                  <label style={labelStyle} htmlFor="vp-message">The message it came from</label>
                  <select id="vp-message" style={inputStyle} value={messageId} onChange={(e) => setMessageId(e.target.value)}>
                    <option value="">
                      {(sources.data?.messages.length ?? 0) === 0
                        ? `No messages with ${matchedProvider.name} on record`
                        : 'Not from a message on record'}
                    </option>
                    {(sources.data?.messages ?? []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {`${m.direction === 'outbound' ? 'Sent' : 'Received'} ${dateWords(m.at)} · ${m.channel ?? 'message'} · ${
                          m.excerpt ? m.excerpt.slice(0, 60) : m.textDeletedAt ? 'words deleted under retention' : m.subject ?? 'no text'
                        }`}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={labelStyle} htmlFor="vp-contact">Who gave the price</label>
                  <select id="vp-contact" style={inputStyle} value={contactId} onChange={(e) => setContactId(e.target.value)}>
                    <option value="">
                      {(sources.data?.contacts.length ?? 0) === 0
                        ? `No contacts on record for ${matchedProvider.name}`
                        : 'Not named'}
                    </option>
                    {(sources.data?.contacts ?? []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {[c.name ?? c.email ?? 'Unnamed contact', c.role].filter(Boolean).join(', ')}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}
          </div>
        )}

        <div>
          {/* A plain optional link to wherever the price came from — not the
              attach step above, and it sets no `document_id`. */}
          <label style={labelStyle} htmlFor="vp-url">A link to it, if there is one (the invoice, quote, or listing online)</label>
          <input
            id="vp-url"
            style={inputStyle}
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="https://…"
          />
        </div>

        <div>
          <label style={labelStyle} htmlFor="vp-note">Note</label>
          <textarea
            id="vp-note"
            style={{ ...inputStyle, minHeight: 60, resize: 'vertical' }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        {attachError && (
          <p role="alert" style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-1, #211C16)', background: 'var(--paper-1, #F3EFE6)', padding: '8px 10px', borderRadius: 8, margin: 0 }}>
            {attachError}
          </p>
        )}
        {paperOnFile && (
          <div style={{ display: 'grid', gap: 6 }}>
            <button
              type="button"
              disabled={!canSubmit || mutation.isPending}
              onClick={() => record(paperOnFile.documentId)}
              style={{ fontFamily: SANS, fontSize: 14, fontWeight: 600, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--seal-ring, rgba(26,94,107,.32))', background: 'transparent', color: 'var(--seal, #1A5E6B)', cursor: 'pointer' }}
            >
              {paperOnFile.docNumber
                ? `Record it with paper no. ${paperOnFile.docNumber} already on file`
                : 'Record it with the paper already on file'}
            </button>
            <button
              type="button"
              disabled={!canSubmit || mutation.isPending}
              onClick={() => record(undefined)}
              style={{ fontFamily: SANS, fontSize: 14, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--paper-2, #EAE4D8)', background: 'transparent', color: 'var(--ink-2, #4F473C)', cursor: 'pointer' }}
            >
              Record it without a paper
            </button>
          </div>
        )}
        {mutation.isError && (
          <p role="alert" style={{ fontFamily: SANS, fontSize: 12, color: 'var(--ink-1, #211C16)', background: 'var(--paper-1, #F3EFE6)', padding: '8px 10px', borderRadius: 8, margin: 0 }}>
            {apiErrorMessage(mutation.error, 'The price was not recorded.')}
          </p>
        )}

        <ActButton
          type="submit"
          tone="none"
          state={working ? 'busy' : mutation.isError || attachError ? 'failed' : 'idle'}
          busyLabel={attaching ? 'Storing the paper' : 'Recording'}
          failedLabel="Not recorded"
          disabled={!canSubmit && !working}
          style={{
            fontFamily: SANS,
            fontSize: 14,
            fontWeight: 600,
            padding: '10px 14px',
            borderRadius: 10,
            border: 'none',
            background: canSubmit || working ? 'var(--seal, #1A5E6B)' : 'var(--paper-2, #EAE4D8)',
            color: canSubmit || working ? '#fff' : 'var(--ink-4, #665D50)',
            cursor: canSubmit ? 'pointer' : 'default',
          }}
        >
          Record this price
        </ActButton>
      </form>
    </Panel>
  )
}
