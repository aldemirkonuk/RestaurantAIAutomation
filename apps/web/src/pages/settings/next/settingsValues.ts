/**
 * What each setting stands at, in a few words, for the list on /settings.
 * A failed or refused read says so: it is never shown as "not set".
 */

import type { RowTone } from '@/components/settings/HouseList';
import type { TargetMarginReadout } from '@/services/api/pricing';
import type { SectionId } from './st-format';
import { fmtWhen, isRedesignFlag } from './st-format';
import type { Remote, SettingsNextData, VendorTermsRow } from './useSettingsNextData';

export interface SettingValue { text: string; tone: RowTone }

const UNREAD: SettingValue = { text: 'Could not be read', tone: 'bad' };
const UNSET: SettingValue = { text: 'Not set', tone: 'warn' };
const plain = (text: string): SettingValue => ({ text, tone: 'plain' });
const off = (text = 'Off'): SettingValue => ({ text, tone: 'quiet' });
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function read<T>(remote: Remote<T> | undefined, say: (d: T) => SettingValue): SettingValue {
  if (!remote || remote.status === 'idle' || remote.status === 'loading') return { text: 'Loading…', tone: 'quiet' };
  if (remote.status === 'denied') return { text: 'Not yours to see', tone: 'quiet' };
  if (remote.status === 'error') return UNREAD;
  const d = remote.data as (T & { readable?: boolean }) | null;
  if (d && d.readable === false) return UNREAD;
  return say(remote.data as T);
}

export interface OwnReads {
  margin: Remote<TargetMarginReadout>;
  cellar: { data: { registers?: Array<{ carried: boolean | null; needsEvidence?: boolean; strandedItems?: number | null }> } | null; loading: boolean; error: string | null };
  unit: 'ml' | 'oz';
}

export function settingValue(id: SectionId, data: SettingsNextData, own: OwnReads): SettingValue | null {
  switch (id) {
    case 'team':
      return read(data.team, (t) => plain([
        count(t.members.length, 'person', 'people'),
        t.invites === null ? 'invites not shown to you' : t.invites.length ? count(t.invites.length, 'open invite') : null,
      ].filter(Boolean).join(' · ')));
    case 'locations': {
      // The branches come with the session, so a chains read that failed takes nothing from them.
      const branches = count(data.locations.length, 'location');
      if (data.chains.status === 'error') return { text: `${branches} · chains could not be read`, tone: 'warn' };
      if (data.chains.status === 'denied') return plain(`${branches} · chains not yours to see`);
      return read(data.chains, (c) => plain(c.length ? `${branches} · ${count(c.length, 'chain')}` : branches));
    }
    case 'currency':
      return read(data.houseCurrency, (r) => (r.code ? plain(r.code) : UNSET));
    case 'time-zone':
      return read(data.houseTimeZone, (r) => (r.zone ? plain(r.zone.replace(/_/g, ' ')) : UNSET));
    case 'hours':
      return read(data.hours, (r) => {
        if (r.storedHoursErrors) return UNREAD;
        if (r.operatingHours === null) return UNSET;
        const days = Object.values(r.operatingHours).filter((d) => d.length > 0).length;
        return plain(days === 0 ? 'Closed every day' : days === 7 ? 'Open every day' : `Open ${count(days, 'day')} a week`);
      });
    case 'carrying-cost':
      return read(data.houseCarryingCost, (r) => (r.percentPerMonth === null ? off('Not set') : plain(`${r.percentPerMonth}% a month`)));
    case 'ask-training':
      return read(data.houseAskTraining, (r) => (r.optedOut ? off() : plain('On')));
    case 'vendor-terms':
      return read(data.vendorTerms, (r) => {
        if (!r.sources.providers.readable || !r.sources.statedTerms.readable) return UNREAD;
        const stated = r.vendors.filter((v) => v.statedAt).length;
        if (r.vendors.length === 0) return off('No vendors yet');
        const clash = r.vendors.filter(termsDisagree).length;
        const said = `${stated} of ${r.vendors.length} vendors stated`;
        return clash ? { text: `${said} · orders disagree with ${clash}`, tone: 'warn' } : plain(said);
      });
    case 'thresholds':
      return read(data.thresholds, (r) => {
        const on = r.thresholds.filter((t) => t.enabled).length;
        return on === 0 ? off('No rule set') : plain(`${count(on, 'rule')} on`);
      });
    case 'target-margin':
      return read(own.margin, (r) => {
        const parts = [r.bottlePct !== null ? `Bottle ${r.bottlePct}%` : null, r.glassPct !== null ? `Glass ${r.glassPct}%` : null].filter(Boolean);
        return parts.length ? plain(parts.join(' · ')) : off('Not set');
      });
    case 'cellar': {
      if (own.cellar.error) return UNREAD;
      const rows = own.cellar.data?.registers;
      if (own.cellar.loading || !rows) return { text: 'Loading…', tone: 'quiet' };
      const kept = rows.filter((r) => r.carried).length;
      // The page behind this row says how many need a look; the row says it too.
      const look = rows.filter((r) => r.needsEvidence || (!r.carried && (r.strandedItems ?? 0) > 0)).length;
      const said = kept ? `${kept} of ${rows.length} kept` : 'Nothing chosen yet';
      if (look) return { text: `${said} · ${look} to look at`, tone: 'warn' };
      return kept ? plain(said) : off(said);
    }
    case 'features':
      return read(data.flags, (f) => {
        const on = Object.entries(f).filter(([k, v]) => v && !isRedesignFlag(k)).length;
        return f.enable_ai_autonomous_send
          ? { text: `${on} on · replies send without approval`, tone: 'warn' }
          : on ? plain(`${on} on`) : off('None on');
      });
    case 'digest':
      return read(data.digest, (d) => (!d || !d.stated ? off('Not set') : d.digestEnabled ? plain(`Daily, ${String(d.digestHour ?? 0).padStart(2, '0')}:00`) : off()));
    case 'mail-reading':
      return read(data.houseToneScoring, (r) => (r.enabled === null ? UNREAD : r.enabled ? plain('On') : off()));
    case 'notifications':
      return read(data.notif, (n) => {
        const doors = [n.email ? 'Email' : null, n.push ? 'phone' : null, n.sms ? 'text' : null].filter(Boolean).join(', ');
        return doors ? plain(doors.charAt(0).toUpperCase() + doors.slice(1)) : { text: 'All off', tone: 'warn' };
      });
    case 'measurement':
      return plain(own.unit === 'oz' ? 'Ounces' : 'Millilitres');
    case 'map':
      return read(data.prefs, (p) => {
        const s = p.preferences.mapDefaultScope ?? 'continent';
        return plain(s.charAt(0).toUpperCase() + s.slice(1));
      });
    case 'ledger':
      return read(data.ledger, (l) => (l.entries.length ? plain(l.entries[0].occurredAt ? `Last ${fmtWhen(l.entries[0].occurredAt)}` : count(l.entries.length, 'change')) : off('No change yet')));
    default:
      return null;
  }
}

/** Some term this vendor stated is contradicted by what its orders and deliveries did. */
export function termsDisagree(v: VendorTermsRow): boolean {
  return [v.orderCutoff, v.deliveryWeekdays, v.minimumOrder, v.leadTimeDays, v.paymentTerms].some((c) => Boolean(c.contradiction));
}

/** The one thing a new house should set next, in the order the numbers depend on it. */
export function nextToSet(data: SettingsNextData): { id: SectionId; say: string; why: string } | null {
  if (!data.canManage) return null;
  const cur = data.houseCurrency;
  if (cur.status === 'ok' && cur.data?.readable && !cur.data.code) return { id: 'currency', say: 'Choose your currency', why: 'Until then, money shows without one.' };
  const tz = data.houseTimeZone;
  if (tz.status === 'ok' && tz.data?.readable && !tz.data.zone) return { id: 'time-zone', say: 'Choose your time zone', why: 'It decides which deliveries were on time.' };
  if (data.hours.status === 'ok' && data.hours.data && data.hours.data.operatingHours === null && !data.hours.data.storedHoursErrors) {
    return { id: 'hours', say: 'Add your opening hours', why: 'Until then, nothing here knows when you are open.' };
  }
  if (data.team.status === 'ok' && data.team.data?.members.length === 1 && data.team.data.invites?.length === 0) {
    return { id: 'team', say: 'Invite your people', why: 'You are the only one here.' };
  }
  return null;
}
