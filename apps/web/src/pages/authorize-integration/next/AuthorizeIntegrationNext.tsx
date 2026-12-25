import { useParams, useSearchParams } from 'react-router-dom'
import { AuthorizeShell } from '../AuthorizeShell'
import { Why } from '../../../components/mudavym/Why'
import { HoldToApprove } from '../../../components/mudavym/HoldToApprove'
import type { StatuteCitation } from '../../../services/api/integrations'
import { useIntegrationConsent } from '../useIntegrationConsent'
import { sameSiteReturnPath } from '../consent-browser'
import { Arriving, SkeletonRows } from '../../../components/mudavym'
import { inWords } from './words'
import './consent.css'

function Citations({ values }: { values: StatuteCitation[] }) {
  return <ul className="mdv-consent-citations">{values.map(value => <li key={`${value.statute}:${value.url}`}>
    <a href={value.url} target="_blank" rel="noopener noreferrer">{value.statute}</a>
    <p>{inWords(value.says)}</p><small>Read {value.fetchedOn}</small>
  </li>)}</ul>
}

/** A long disclosure opens with its first sentence; the rest is one tap away and still part of what is sealed. */
function Disclosure({ words }: { words: string }) {
  const first = /^.*?[.](?=\s+[A-Z])/s.exec(words)?.[0]
  if (!first || words.split(/\s+/).length <= 25) return <>{inWords(words)}</>
  return <>{inWords(first)}<Why label="Read on"><p>{inWords(words.slice(first.length).trim())}</p></Why></>
}

/** What is read and who sees it stays whole: it is what the person is agreeing to. */
function Whole({ words }: { words: string }) {
  return <>{words.replace(/[.]\s+(?=[A-Z])/g, '.\n').split('\n').map(line => <p key={line}>{inWords(line)}</p>)}</>
}

export default function AuthorizeIntegrationNext() {
  const { integrationId } = useParams<{ integrationId: string }>()
  const [search] = useSearchParams()
  const returnPath = sameSiteReturnPath(search.get('returnPath'))
  const consent = useIntegrationConsent(integrationId, returnPath)
  const doc = consent.disclosure
  const entry = doc?.integration
  const retention = doc?.retention
  // A single exit: the Cancel button below already returns to `returnPath`
  // (and disables itself mid-redirect); a second footer link doing the same
  // thing was a duplicate exit (KL audit J12). `homeHref` stays -- it is the
  // shell's own "leave the flow entirely" affordance, not this page's.
  //
  // AuthorizeShell draws its own frame -- see that file's header for why
  // (round 5, 2026-09-21: PageGate does not mount a working HouseHeader for
  // this NO_CHROME page, so there was never an ambient masthead to defer to).
  return <AuthorizeShell title={entry ? `Connect ${entry.label}` : 'Permission to connect'}
    voice={doc?.statements.personalAccount ?? (consent.error ? undefined : '\u00a0')} measure="document"
    homeHref="/profile">
    <div className="mdv-consent">
      {consent.error ? <div role="alert" className="mdv-alert"><p>{consent.error}</p><button className="mdv-btn" onClick={consent.reload}>Read again</button></div>
        : !doc ? <Arriving ready={false} label="Reading the permission and this house’s retention facts…" shape={<SkeletonRows rows={10} rowHeight={88} />}>{null}</Arriving>
        : <div className="mdv-handed">
          <p className="mdv-consent-intro">{inWords(doc.integration.description)}</p>
          {!doc.integration.available ? <p className="mdv-alert" role="status">{doc.integration.unavailableReason ?? 'This integration is unavailable on this deployment.'}</p> : <>
            <section><h2>What this permission allows</h2><ol className="mdv-consent-scopes">
              {doc.integration.scopes.map(scope => <li key={scope.scope}>
                <h3>{scope.label}</h3><div className="mdv-consent-reason"><Disclosure words={scope.reason} /></div><code>{scope.scope}</code>
              </li>)}
            </ol></section>
            <section><h2>What it does not ask for</h2><ul>{doc.integration.notRequested.map(value => <li key={value}>{inWords(value)}</li>)}</ul></section>
            <section><h2>Where it goes</h2><dl className="mdv-consent-facts">
              {([
                ['What we read', doc.integration.dataHandling?.reads],
                ['What we never read', doc.integration.dataHandling?.doesNotRead],
                ['Where it lands', doc.integration.dataHandling?.landsIn],
                ['Who can see it', doc.integration.dataHandling?.visibleTo],
                ['How long it stays', doc.integration.dataHandling?.keptFor],
              ] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{
                label === 'Where it lands' || label === 'How long it stays'
                  ? <Disclosure words={value ?? 'The deployment did not supply this disclosure.'} />
                  : <Whole words={value ?? 'The deployment did not supply this disclosure.'} />}</dd></div>)}
              {doc.integration.dataHandling?.notices && <div data-testid="consent-notices"><dt>Delivery notices</dt><dd>{inWords(doc.integration.dataHandling.notices)}</dd></div>}
            </dl></section>
            {doc.integration.mirrorsMail && <section><h2>The house’s copy of the mail</h2>
              {!retention ? <p role="alert">The retention facts are unavailable. This permission cannot be approved yet.</p> : <>
                <dl className="mdv-consent-window">
                  <div><dd>{retention.figureDays}</dd><dt>days for the mail itself</dt></div>
                  <div><dd>{retention.jurisdiction.factsFloorYears}</dd><dt>years for the order’s facts, in {retention.jurisdiction.label}</dt></div>
                </dl>
                {retention.jurisdiction.defaultedBecause && <p className="mdv-alert">{inWords(retention.jurisdiction.defaultedBecause)}</p>}
                <Why label="Why these numbers">
                  <p>{inWords(retention.split)}</p><p>{inWords(retention.windowIntro)}</p><p>{inWords(retention.basis)}</p>
                  <p>{inWords(doc.statements.retentionCadence)}</p>
                  {retention.storedAt && <p>Stored derivation: {retention.storedAt}</p>}
                  <p>{inWords(retention.jurisdiction.why)}</p>
                  <Citations values={retention.jurisdiction.citations} />
                  <Citations values={retention.storageLimitation} />
                </Why>
                <h3>If you disconnect</h3><p>{inWords(retention.revocation)}</p>
                {!retention.archive ? <p className="mdv-alert">The archive choice could not be described.</p> : <>
                  {retention.archive.unavailableBecause && <p className="mdv-alert">{inWords(retention.archive.unavailableBecause)}</p>}
                  <Why label="Keeping your own copy">
                    <p>{inWords(retention.archive.intro)}</p>
                    <ul>{Object.values(retention.archive.options).map(value => <li key={value}>{inWords(value)}</li>)}</ul>
                    <p>{inWords(retention.archive.says)}</p>
                    {retention.archive.paidTierRefusal && <p>{inWords(retention.archive.paidTierRefusal)}</p>}
                    {retention.archive.jurisdictionNote && <p>{inWords(retention.archive.jurisdictionNote)}</p>}
                  </Why>
                </>}
              </>}
            </section>}
            <section className="mdv-consent-seal">
              <ul>{[doc.statements.providerNext, doc.statements.tokenStorage, doc.statements.revocation].filter(Boolean).map(words => <li key={words}>{inWords(words)}</li>)}</ul>
              <a className="mdv-link" href="/privacy">Privacy notice</a>
              {consent.actionError && <div className="mdv-alert" role="alert"><p>{consent.actionError}</p><button className="mdv-btn" onClick={consent.reload}>Read current permission</button></div>}
              <HoldToApprove key={`${doc.integration.id}:${doc.digest}`} onChallenge={consent.challenge} onApprove={consent.approve}
                disabled={consent.redirecting || (doc.integration.mirrorsMail === true && !retention)}
                label={`Hold to continue to ${doc.integration.providerLabel}`} approvedLabel={`Opening ${doc.integration.providerLabel}`}
                boundSummary={`Permission for ${doc.integration.label}, with the words and retention facts on this page, the folded ones included.`} />
              <button className="mdv-btn" disabled={consent.redirecting} onClick={() => window.location.assign(returnPath)}>Cancel</button>
            </section>
          </>}
        </div>}
    </div>
  </AuthorizeShell>
}
