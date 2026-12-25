/** /calendar in the last week of December: 40 entries, deliveries late and landed, an engagement party, a closure, rain, and a meeting nobody noted. */
const NOW = '2026-12-25T09:40:00Z' // 12:40 in Izmir
const VENDORS = ['Yılmazlar Alkollü İçecekler Dağıtım ve Pazarlama Ltd. Şti.', 'Ege Balıkçılık ve Su Ürünleri Kooperatifi', 'Urla Şarapçılık A.Ş.', 'Kavaklıdere Şarapları Ege Bölge Bayii', 'Tire Süt Kooperatifi', 'Özkan Kardeşler Et ve Et Mamulleri San. Tic.', 'Alaçatı Ot ve Yeşillik Pazarı']
// day of December (32+ = January), title, type, start, end, vendor, order state
const E = [
  [1, 'Aylık sayım: mahzen', 'inventory', '10:00', '13:00'], [2, 'Rakı ve bira teslimatı', 'delivery', '11:00', null, 0, 'delivered'], [3, 'Balık teslimatı', 'delivery', '07:30', null, 1, 'verified'],
  [4, 'Süt ürünleri', 'delivery', '08:00', null, 4, 'delivered'], [7, 'Kavaklıdere: Ankara’dan gelen kırmızılar', 'delivery', '14:00', null, 3, 'partially_received'], [8, 'Vergi danışmanı ile görüşme', 'meeting', '15:00', '16:00'],
  [9, 'Balık teslimatı', 'delivery', '07:30', null, 1, 'verified'], [10, 'Et teslimatı', 'delivery', '09:00', null, 5, 'delivered'], [11, 'Urla Şarapçılık tadımı', 'tasting', '16:00', '18:00', 2],
  [14, 'Rakı ve bira teslimatı', 'delivery', '11:00', null, 0, 'delivered'], [15, 'Belediye ruhsat yenileme: son gün', 'reminder', null, null], [16, 'Balık teslimatı', 'delivery', '07:30', null, 1, 'verified'],
  [17, 'Et teslimatı', 'delivery', '09:00', null, 5, 'delivered'], [18, 'Süt ürünleri', 'delivery', '08:00', null, 4, 'delivered'], [21, 'Rakı ve bira teslimatı', 'delivery', '11:00', null, 0, 'delivered'],
  [22, 'Personel toplantısı: yılbaşı planı', 'meeting', '15:00', '15:45'], [23, 'Balık teslimatı', 'delivery', '07:30', null, 1, 'verified'], [24, 'Et teslimatı', 'delivery', '09:00', null, 5, 'ordered'],
  [25, 'Süt ürünleri', 'delivery', '08:00', null, 4, 'delivered'], [25, 'Yılbaşı şarapları: Urla Vourla ve Nexus, 14 kasa', 'delivery', '14:00', null, 2, 'in_transit'], [25, 'Ot ve yeşillik', 'delivery', '15:30', null, 6, 'ordered'], [25, 'Kavaklıdere bölge müdürü ile fiyat görüşmesi', 'meeting', '16:30', '17:15', 3], [25, 'Klima bakım servisi arayacak', 'reminder', null, null],
  [26, 'Yalçınkaya nişanı: 48 kişi, set menü ve rakı', 'custom-event', '19:00', '23:30'], [26, 'Balık teslimatı (nişan için ek 20 kg levrek)', 'delivery', '07:30', null, 1, 'approved'], [26, 'Çiçek ve masa süslemesi', 'delivery', '13:00', null, null, null], [26, 'Fazladan bardak kiralama', 'order', null, null],
  [27, 'Haftalık bar sayımı', 'inventory', '10:00', '11:30'], [27, 'Canlı müzik: Ege üçlüsü', 'custom-event', '20:30', '23:00'], [28, 'Yılbaşı menüsü baskıya gidiyor', 'reminder', null, null], [28, 'Rakı ve bira teslimatı', 'delivery', '11:00', null, 0, 'pending_approval'],
  [29, 'Et teslimatı', 'delivery', '09:00', null, 5, 'negotiating'], [29, 'Şampanya tadımı', 'tasting', '17:00', '18:00', 3], [30, 'Balık teslimatı', 'delivery', '07:30', null, 1, 'ordered'], [30, 'Tüm mahzen sayımı', 'inventory', '09:00', '13:00'],
  [31, 'Yılbaşı gecesi: 96 kişi, tek oturum', 'custom-event', '20:00', '02:00'], [31, 'Buz teslimatı', 'delivery', '16:00', null, null, null], [32, 'Yılbaşı tatili: kapalıyız', 'holiday', null, null, null, null, 2], [34, 'Kira ödemesi', 'reminder', null, null],
]
const iso = (n) => new Date(Date.UTC(2026, 11, n)).toISOString().slice(0, 10)
const PAST = Array.from({ length: 25 }, (_, i) => i)

export default {
  route: '/calendar',
  now: NOW,
  api({ path, method, query, house }) {
    if (method !== 'GET') return undefined
    const row = ([d, title, eventType, a, b, v, state, more], i) => ({
      id: `ev-${i}`, restaurantId: house, title, eventType, eventDate: iso(d), ...(more ? { eventDateEnd: iso(d + more) } : {}), allDay: !a && eventType !== 'order', ...(a ? { eventTime: `${a}:00` } : {}), ...(b ? { eventTimeEnd: `${b}:00` } : {}),
      ...(v != null ? { providerId: `prov-${v}` } : {}), ...(state ? { orderId: `ord-${i}` } : {}), source: state ? 'order' : 'manual', status: 'pending', reminderEnabled: i % 4 === 0, reminderDaysBefore: 1, reminderSent: false,
      isRecurring: false, createdAt: NOW, updatedAt: NOW,
    })
    if (path === '/calendar/events') {
      const from = query.get('startDate'), to = query.get('endDate')
      const events = E.map(row).filter((e) => (e.eventDateEnd ?? e.eventDate) >= from && e.eventDate <= to)
      return { events, total: events.length, page: 1, limit: 500, hasMore: false, linkedOrdersReadable: true, linkedOrders: E.flatMap(([, , , , , , state], i) => (state ? [{ id: `ord-${i}`, orderNumber: `PO-2026-0${400 + i}`, status: state.toUpperCase() }] : [])) }
    }
    if (path === '/providers') return VENDORS.map((name, i) => ({ id: `prov-${i}`, name, primaryBusinessType: 'Distributor', winePortfolio: '', phone: '', email: '', physicalAddress: 'İzmir', website: '', restaurantId: house }))
    if (path === '/calendar/weather') {
      const readings = [[25, 61, 48, 70, 'Rain Showers'], [26, 57, 45, 90, 'Heavy Rain'], [27, 55, 43, 40, 'Mostly Cloudy'], [28, 58, 44, 10, 'Partly Sunny'], [29, 60, 45, null, 'Sunny'], [30, 59, 46, 20, 'Partly Cloudy'], [31, 54, 41, 60, 'Chance Rain Showers']]
      return {
        from: query.get('from'), to: query.get('to'), coordinate: { latitude: 38.42, longitude: 27.14 }, forecastInAdvance: [], observations: [], observationRefusal: null, refusal: null, refusalReason: null, staleReason: null, ageMinutes: 22, askedTheIssuer: true, issuer: 'NOAA/NWS', horizonDays: 7, advisoriesReadable: true,
        readings: readings.map(([d, hi, lo, rain, words]) => ({ businessDate: iso(d), issuer: 'NOAA/NWS', issuerDetail: 'IZM', issuedAt: '2026-12-25T06:10:00Z', fetchedAt: NOW, validFrom: NOW, validTo: NOW, temperatureHigh: hi, temperatureLow: lo, temperatureUnit: 'F', precipitationProbability: rain, precipitationAmountMm: null, windSummary: '15 mph SW', shortForecast: words })),
        advisories: [{ headline: 'Kuvvetli yağış ve fırtına uyarısı, cumartesi 06:00 ile 22:00 arası', event: 'Wind Advisory', severity: 'Moderate', onset: '2026-12-26T03:00:00Z', ends: '2026-12-26T19:00:00Z' }],
      }
    }
    if (path === '/calendar/day-record') {
      return {
        from: query.get('from'), to: query.get('to'), currency: { code: 'TRY', readable: true }, posConnected: true, recordedRefusal: null, weatherRefusal: null, pairsWritten: 0,
        days: PAST.filter((i) => i > 0 && iso(i) >= query.get('from') && iso(i) <= query.get('to')).map((d) => {
          const covers = d % 7 === 0 ? null : 64 + ((d * 37) % 70), shut = d === 6
          return { businessDate: iso(d), recorded: { covers: shut ? null : covers, netSales: shut ? null : 48000 + d * 2130, netSalesCheckCount: shut ? 0 : 41, checkCount: shut ? 0 : 41, excluded: shut, exclusionReason: shut ? 'Elektrik kesintisi' : null }, forecastInAdvance: d % 3 ? { issuer: 'NOAA/NWS', issuedAt: '2026-12-01T06:00:00Z', leadDays: d % 4, temperatureHigh: 50 + (d % 9), temperatureLow: 40, temperatureUnit: 'F', precipitationProbability: 20, shortForecast: 'Cloudy' } : null, observed: null, forecastErrorC: null, scoreWithheld: 'No station reported this day.', line: shut ? 'The house was shut on this day.' : covers === null ? 'Covers were not recorded on this day.' : `${covers} covers recorded.` }
        }),
      }
    }
    if (path === '/calendar/reminders/status') {
      return { jobName: 'calendar-reminders', cronExpression: '*/15 * * * *', intervalMinutes: 15, lookaheadDays: 60, granularity: 'days', served: true, servedReason: null, armed: true, armedFlag: 'CALENDAR_REMINDERS_ENABLED', timeZone: 'Europe/Istanbul', ledgerReadable: true, lastRun: { startedAt: '2026-12-25T09:30:00Z', finishedAt: '2026-12-25T09:30:02Z', considered: 6, sent: 2, deferredQuietHours: 0, expired: 0, failed: 1, truncated: false, error: null }, nextRunAt: '2026-12-25T09:45:00Z', unconfirmed: 0, pending: 9, deliveredToMe: 4, viewer: { remindersEnabled: true, quietHours: { enabled: true, start: '00:00', end: '08:00' }, usingDefaults: false } }
    }
    if (path === '/calendar/day-notes') return [{ id: 'dn-1', businessDate: iso(8), docType: 'meeting_memo', eventTitle: 'Vergi danışmanı ile görüşme', body: 'KDV iadesi ocakta.', authorName: 'Deniz Kaya', createdAt: NOW }]
    return undefined
  },
}
