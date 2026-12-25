/**
 * /settings: a short searchable list, each row saying what it stands at now,
 * opening one setting at a time.
 *
 * `?tab=<id>` opens a setting, so every old bookmark still lands on its own
 * register; `#a-<group>` scrolls the list and `#st-section-<id>` opens the
 * setting it names. The four connection tabs moved to /connections and forward
 * there.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { PageHead } from '@/components/mudavym/PageHead';
import { Why } from '@/components/mudavym/Why';
import { LinkRow, ListGroup, NoMatch, SearchField, matches } from '@/components/settings/HouseList';
import { useAuth } from '@/contexts/AuthContext';
import { useArrive } from '@/lib/mudavym/pageMotion';
import { useMudavymDesign } from '@/lib/mudavym/useMudavymDesign';
import { INVITE_PARAM } from '@/lib/opensInviteSheet';
import { useCellarRegisters } from '@/pages/cellar/next/useCellarNextData';
import { getTargetMargin, type TargetMarginReadout } from '@/services/api/pricing';
import { useRestaurantSettingsStore } from '@/stores';
import {
  CONNECTIONS_ANCHOR, KEPT_NOTE, SETTINGS_GROUPS, SETTINGS_GROUP_ORDER, errText, groupForHash,
  isCollapsedSection, isSectionId, keptTally, sectionSpec, sectionsFor, type SectionId,
} from './st-format';
import { useSettingsNextData, type Remote, type SettingsNextData } from './useSettingsNextData';
import { certaintyTallyLine } from './certaintyTally';
import { nextToSet, settingValue, type OwnReads } from './settingsValues';
import { TeamSection } from './TeamSection';
import { ServicesSection } from './ServicesSection';
import { EmailSection } from './EmailSection';
import NotifySection from './NotifySection';
import { LocationsSection } from './LocationsSection';
import { MeasurementSection } from './MeasurementSection';
import { MapSection } from './MapSection';
import FeaturesSection from './FeaturesSection';
import { PosSection } from './PosSection';
import { CalendarSection } from './CalendarSection';
import { CellarSection } from './CellarSection';
import { VendorTermsSection } from './VendorTermsSection';
import { ThresholdsSection } from './ThresholdsSection';
import { LedgerSection } from './LedgerSection';
import { CurrencySection } from './CurrencySection';
import { CarryingCostSection } from './CarryingCostSection';
import { TimeZoneSection } from './TimeZoneSection';
import { MailReadingSection } from './MailReadingSection';
import { HoursSection } from './HoursSection';
import { DigestRow } from './DigestRow';
import { AskTrainingSection } from './AskTrainingSection';
import { ConsentPanelOpener } from './ConsentPanel';
import { TargetMarginSection } from './TargetMarginSection';
import '@/components/settings/house-list.css';

function renderSetting(id: SectionId, data: SettingsNextData) {
  switch (id) {
    case 'team': return <TeamSection data={data} />;
    case 'services': return <ServicesSection data={data} />;
    case 'email': return <EmailSection data={data} />;
    case 'notifications': return <NotifySection data={data} />;
    case 'locations': return <LocationsSection data={data} />;
    case 'measurement': return <MeasurementSection />;
    case 'map': return <MapSection data={data} />;
    case 'features': return <FeaturesSection data={data} />;
    case 'pos': return <PosSection data={data} />;
    case 'calendar': return <CalendarSection data={data} />;
    case 'cellar': return <CellarSection />;
    case 'vendor-terms': return <VendorTermsSection data={data} />;
    case 'thresholds': return <ThresholdsSection data={data} />;
    case 'ledger': return <LedgerSection data={data} />;
    case 'currency': return <CurrencySection data={data} />;
    case 'carrying-cost': return <CarryingCostSection data={data} />;
    case 'time-zone': return <TimeZoneSection data={data} />;
    case 'mail-reading': return <MailReadingSection data={data} />;
    case 'hours': return <HoursSection data={data} />;
    case 'digest': return <DigestRow data={data} />;
    case 'ask-training': return <><AskTrainingSection data={data} /><ConsentPanelOpener data={data} /></>;
    case 'target-margin': return <TargetMarginSection canManage={data.canManage} />;
    default: return null;
  }
}

export interface SettingsNextProps {
  ground?: 'charcoal';
}

function StaffAskManager({ ground }: { ground?: 'charcoal' }) {
  return (
    <div className="mudavym hl-page" data-ground={ground}>
      <div className="hl-page__in">
        <PageHead title="Ask a manager." status="Settings belong to whoever runs the floor." />
        <ListGroup title="Yours">
          <LinkRow label="Your profile" to="/profile" />
          <LinkRow label="Help" to="/help" />
        </ListGroup>
      </div>
    </div>
  );
}

export default function SettingsNext({ ground }: SettingsNextProps) {
  const { user, activeRole } = useAuth();
  const role = (activeRole ?? user?.role ?? null) as 'owner' | 'manager' | 'staff' | null;
  // Above the data hook on purpose: a staff member's page asks the gateway for nothing.
  if (role === 'staff') return <StaffAskManager ground={ground} />;
  return <SettingsNextLoaded ground={ground} />;
}

/** The two values the shared hook does not already read. */
function useOwnReads(): OwnReads {
  const [margin, setMargin] = useState<{ status: Remote<unknown>['status']; data: TargetMarginReadout | null; error: string | null }>(
    { status: 'loading', data: null, error: null });
  useEffect(() => {
    let live = true;
    getTargetMargin()
      .then((data) => { if (live) setMargin({ status: 'ok', data, error: null }); })
      .catch((e: unknown) => { if (live) setMargin({ status: 'error', data: null, error: errText(e) }); });
    return () => { live = false; };
  }, []);
  const cellar = useCellarRegisters();
  const unit = useRestaurantSettingsStore((s) => s.measurementUnit);
  return { margin: { ...margin, reload: () => undefined, set: () => undefined }, cellar, unit };
}

function SettingsList({ data, connectionsOn, cameFrom }: { data: SettingsNextData; connectionsOn: boolean; cameFrom: SectionId | null }) {
  const own = useOwnReads();
  const [query, setQuery] = useState('');
  const live = useMemo(() => new Set(sectionsFor(connectionsOn).map((s) => s.id)), [connectionsOn]);
  const { hash } = useLocation();
  const arrive = useArrive<HTMLDivElement>();

  // Back from a setting, the row you left is where you land.
  useEffect(() => {
    if (cameFrom) document.querySelector<HTMLElement>(`[data-testid="st-row-${cameFrom}"]`)?.focus({ preventScroll: false });
  }, [cameFrom]);
  useEffect(() => {
    const group = hash.startsWith('#a-') ? groupForHash(hash) : null;
    const el = group && document.getElementById(`a-${group}`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' });
  }, [hash]);

  const groups = SETTINGS_GROUP_ORDER.map((group) => ({
    id: group,
    title: SETTINGS_GROUPS[group].title,
    rows: SETTINGS_GROUPS[group].members.filter((id) => live.has(id)).map((id) => ({ spec: sectionSpec(id), value: settingValue(id, data, own) }))
      .filter(({ spec, value }) => matches(query, SETTINGS_GROUPS[group].title, spec.label, spec.title, spec.description, value?.text)),
  })).filter((g) => g.rows.length > 0);
  const connectionsRow = connectionsOn && matches(query, 'Connections services POS till email calendar cards servers');
  const unread = SETTINGS_GROUP_ORDER.flatMap((g) => SETTINGS_GROUPS[g].members).filter((id) => live.has(id) && settingValue(id, data, own)?.tone === 'bad');
  const next = nextToSet(data);
  const tally = certaintyTallyLine(data);

  return (
    <>
      <PageHead title="Settings" status={unreadLine(unread)}>
        <SearchField value={query} onChange={setQuery} label="Find a setting" />
      </PageHead>
      <nav aria-label="Settings" ref={arrive as unknown as React.RefObject<HTMLElement>}>
        {next && !query ? (
          <Link className="hl-next hl-next--link" to={`/settings?tab=${next.id}`} data-testid="st-next">
            <span className="hl-next__say"><strong>{next.say}</strong><span>{next.why}</span></span>
            <span className="hl-chev" aria-hidden="true" />
          </Link>
        ) : null}
        {groups.map((g) => (
          <ListGroup key={g.id} id={`a-${g.id}`} title={g.title}>
            {g.rows.map(({ spec, value }) => (
              <LinkRow key={spec.id} to={`/settings?tab=${spec.id}`} label={spec.title} testId={`st-row-${spec.id}`}
                value={value?.text} tone={value?.tone} />
            ))}
          </ListGroup>
        ))}
        {connectionsRow ? (
          <ListGroup title="Elsewhere">
            <LinkRow to="/connections" label="Connections" value="Till, mail, calendar, cards" />
          </ListGroup>
        ) : null}
        {groups.length === 0 && !connectionsRow ? <NoMatch query={query} what="setting" onClear={() => setQuery('')} /> : null}
      </nav>
      <div className="hl-after">
        <Why label="Where settings are kept">
          <p>{keptTally(connectionsOn).replace(/^./, (c) => c.toUpperCase())}. Each setting says which when you open it.</p>
          <p>
            Features, vendor terms, approval limits, currency, time zone and mail reading also record who changed them and
            what they were before: see <Link to="/settings?tab=ledger">What changed here</Link>. The others are not
            recorded there yet; where one has a date, it is shown.
          </p>
          <p>
            A setting shown without a switch is one the product stores and never reads. A term marked inferred was worked
            out from this restaurant&rsquo;s own orders and is never written down as a fact.
          </p>
          {tally ? <p data-testid="st-certainty-tally">{tally}</p> : null}
        </Why>
        <footer className="hl-foot">
          <a href="mailto:support@mudavym.com">support@mudavym.com</a>
          <Link to="/help">Help</Link>
          <Link to="/privacy">Privacy</Link>
        </footer>
      </div>
    </>
  );
}

function unreadLine(ids: SectionId[]) {
  if (ids.length === 0) return undefined;
  return <>{ids.length > 2 ? `${ids.length} settings` : ids.map((id) => sectionSpec(id).title).join(' and ')} could not be read just now.</>;
}

function OneSetting({ id, data }: { id: SectionId; data: SettingsNextData }) {
  const spec = sectionSpec(id);
  const top = useRef<HTMLDivElement>(null);
  const arrive = useArrive<HTMLDivElement>();
  useEffect(() => {
    const el = top.current;
    // Only when the list was scrolled: the page already starts at the top otherwise.
    if (typeof el?.scrollIntoView === 'function' && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
  }, []);
  return (
    <div ref={top} id={`st-section-${id}`} data-testid={`st-section-${id}`} data-section={id}>
      <Link className="hl-back" to="/settings" state={{ from: id }}>All settings</Link>
      <PageHead title={spec.title} status={spec.description} />
      <div ref={arrive} className="st-one">
        {renderSetting(id, data)}
        <Why label="Where this is kept"><p>{KEPT_NOTE[spec.kind]}</p></Why>
      </div>
    </div>
  );
}

function SettingsNextLoaded({ ground }: SettingsNextProps) {
  const [params] = useSearchParams();
  const { hash, state } = useLocation();
  const tab = params.get('tab');
  const connectionsOn = useMudavymDesign('connections');
  const data = useSettingsNextData();
  const forward = useCallback((next: string) => {
    const p = new URLSearchParams(params);
    p.set('tab', next);
    return <Navigate to={{ pathname: '/settings', search: `?${p}` }} replace />;
  }, [params]);

  if (connectionsOn && isCollapsedSection(tab)) {
    return <Navigate to={`/connections#${CONNECTIONS_ANCHOR[tab]}`} replace />;
  }
  const hashed = hash.startsWith('#st-section-') ? hash.slice('#st-section-'.length) : null;
  if (!tab && isSectionId(hashed)) return forward(hashed);
  if (!tab && params.get(INVITE_PARAM) === '1') return forward('team');

  const open = isSectionId(tab) ? tab : null;
  const from = (state as { from?: string } | null)?.from ?? null;
  return (
    <div className="mudavym hl-page" data-ground={ground}>
      <div className="hl-page__in">
        {open
          ? <OneSetting key={open} id={open} data={data} />
          : <SettingsList data={data} connectionsOn={connectionsOn} cameFrom={isSectionId(from) ? from : null} />}
      </div>
    </div>
  );
}
