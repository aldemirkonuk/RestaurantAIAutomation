/** A busy Izmir meyhane's mail: 26 people, some waiting for days, some letters that never arrived. */
const NOW = '2026-12-25T10:30:00+03:00'
const ago = (hours) => new Date(Date.parse(NOW) - hours * 3_600_000).toISOString()
const uuid = (n) => `7c1d0f2a-4b6e-4a3c-9d11-${String(n).padStart(12, '0')}`

// name, kind, hours since the last letter, waiting, last line, extras
const PEOPLE = [
  ['Ege Balıkçılık ve Su Ürünleri Sanayi Ltd. Şti.', 'vendor', 1.2, true, 'Merhaba, yarın sabah için levrek 14 kg olarak hazır, çipura ise en fazla 9 kg. Onaylarsanız 06:30 aracına yüklüyoruz.', { order: 'PO-2026-0418', threads: 3, isNew: true }],
  ['Kavaklıdere Şarapları A.Ş. (Ege Bölge Müdürlüğü)', 'vendor', 5, true, 'Yeni yıl fiyat listemiz ektedir. 1 Ocak itibarıyla Yakut 75 cl birim fiyatı 412,50 TL olacaktır.', { threads: 2, isNew: true, held: { name: 'Ayşe Demirtaş', mine: false, at: ago(4), by: uuid(901) } }],
  ['Tire Süt Müstahsilleri Kooperatifi', 'vendor', 27, true, 'İrsaliyede 12 teneke yazıyor, teslim alınan 11. Farkı bir sonraki faturada düşelim mi?', { order: 'PO-2026-0411', threads: 2 }],
  ['Bornova Sebze Meyve Hali 114 No’lu Dükkân', 'vendor', 53, true, 'Domates 38 TL, salatalık 29 TL, patlıcan 44 TL. Cumartesi için sipariş bekliyoruz.', { channels: ['whatsapp'] }],
  ['Mey Diageo Satış ve Dağıtım', 'vendor', 78, true, 'Vadesi geçen 2 faturanız bulunmaktadır. Ödeme planınızı iletebilir misiniz?', { back: true, threads: 4 }],
  ['Çeşme Zeytinyağı Üreticileri Birliği', 'vendor', 6, false, 'Teşekkürler, 40 teneke için kaparo dekontunu ekte gönderiyoruz.', { unsent: 'DRAFT' }],
  ['Güneydoğu Baharat ve Kuruyemiş Pazarlama', 'vendor', 9, false, 'Antep fıstığı (iç, yeşil) 5 kg ve pul biber 10 kg siparişimizi teyit eder misiniz?', { unsent: 'did_not_arrive', order: 'PO-2026-0407' }],
  ['Yeşilova Et Entegre Tesisleri', 'vendor', 22, false, 'Kuzu kol için teklifinizi salı gününe kadar bekliyoruz.', { awaiting: 98 }],
  ['Alaçatı Organik Yumurta', 'vendor', 25, false, 'Haftalık 20 viyol devam edelim, teşekkürler.', {}],
  ['İzmir Buz Sanayi', 'vendor', 29, false, 'Teslimat saatini 11:00 olarak güncelledik.', { channels: ['whatsapp', 'email'] }],
  ['Doluca Bağcılık ve Şarapçılık A.Ş.', 'vendor', 31, false, 'Numune kolisi kargoya verildi, takip no 7741-2209-88.', { threads: 2 }],
  ['Merve Yıldırım', 'team', 33, false, 'Cuma akşamı vardiyam için Emre ile değiştik, uygun mu?', {}],
  ['Karşıyaka Fırıncılık', 'vendor', 47, false, 'Ekmek siparişimizi 60 adetten 85 adede çıkarmak istiyoruz.', { awaiting: 80 }],
  ['Selin & Kaan Aydoğan', 'guest', 49, false, '31 Aralık için 8 kişilik masa, bir kişi glütensiz. Mümkün mü?', {}],
  ['Seferihisar Mandalina Kooperatifi', 'vendor', 52, false, 'Fatura düzeltmesi yapıldı, yeni PDF ektedir.', { order: 'PO-2026-0399' }],
  [null, 'vendor', 70, false, 'Fiyat listesi ektedir.', {}],
  ['Urla Bağ Yolu Butik Üreticiler', 'vendor', 74, false, 'Kasım faturası ödendi, dekont ekte.', {}],
  ['Temizlik Dünyası Endüstriyel Ürünler Tic. Ltd. Şti.', 'vendor', 98, false, 'Bulaşık makinesi deterjanı 20 L bidon fiyatınızı öğrenebilir miyiz?', { awaiting: 98 }],
  ['Ödemiş Patates Üreticileri', 'vendor', 120, false, 'Stokta agria kalmadı, Ocak başında yeniden gelecek.', {}],
  ['Efe Rakı Bölge Bayii', 'vendor', 144, false, 'Yılbaşı kampanya koşulları için cumartesi arayacağız.', { threads: 2 }],
  ['Ali Rıza Kahraman', 'team', 150, false, 'SGK bildirgesi imzalandı, taradım.', {}],
  ['Kemalpaşa Kiraz & Reçel Atölyesi', 'vendor', 170, false, 'Vişne reçeli 5 kg kova için teşekkürler.', {}],
  ['Ankara Porselen', 'vendor', 200, false, 'Kırık çıkan 6 tabak için iade formu gönderildi.', {}],
  ['Foça Midye', 'vendor', 260, false, 'Sezon kapandı, Mart ayında görüşmek üzere.', {}],
  ['Hakan Öztürk', 'guest', 300, false, 'Doğum günü için teşekkürler, harika bir akşamdı.', {}],
  ['Manisa Asma Yaprağı', 'vendor', 340, false, 'Salamura yaprak 10 kg gönderildi.', {}],
]
const keyOf = (i) => `${PEOPLE[i][1]}:${uuid(i + 1)}`
const people = PEOPLE.map(([name, kind, h, waiting, lastLine, x], i) => ({
  key: keyOf(i), kind, providerId: kind === 'vendor' ? uuid(i + 1) : null, name, lastAt: ago(h), lastLine,
  lastDirection: x.unsent || x.awaiting ? 'outbound' : 'inbound', waiting, waitingSince: waiting ? ago(h) : null,
  openThreads: x.threads ?? 1, channels: x.channels ?? ['email'],
  newestOpenOrderId: x.order ? uuid(500 + i) : null, newestOpenOrderNumber: x.order ?? null,
  newToYou: x.isNew ?? false, unsentStatus: x.unsent ?? null, awaitingSince: x.awaiting ? ago(x.awaiting) : null,
  backFromNotNow: x.back ?? false, heldBy: x.held ?? null,
}))

const FISH = keyOf(0)
const threads = [
  { key: 'th-levrek', subject: 'Cuma sabahı balık teslimatı: levrek ve çipura miktarları', messageCount: 7, letterCount: 7, lastAt: ago(1.2), lastDirection: 'inbound', waiting: true, orderId: uuid(500), orderNumber: 'PO-2026-0418', newToYou: true },
  { key: 'th-ahtapot', subject: 'Ahtapot fiyatı (Aralık)', messageCount: 3, letterCount: 3, lastAt: ago(74), lastDirection: 'outbound', waiting: false, orderId: null, orderNumber: null, newToYou: false },
  { key: 'th-iade', subject: null, firstWords: 'Dünkü teslimatta 2 kg eksik çıktı', messageCount: 5, letterCount: 5, lastAt: ago(190), lastDirection: 'inbound', waiting: false, orderId: uuid(520), orderNumber: 'PO-2026-0372', newToYou: false },
]
const letter = (id, direction, h, text, x = {}) => ({
  id, direction, channel: 'email', text, aiGenerated: false, status: direction === 'outbound' ? 'SENT' : 'DRAFT',
  sentAt: direction === 'outbound' ? ago(h) : null, receivedAt: direction === 'inbound' ? ago(h) : null, createdAt: ago(h), rawDeletedAt: null,
  door: direction === 'inbound' ? 'house_mailbox' : 'from_house', kind: 'vendor',
  fromAddress: direction === 'inbound' ? 'siparis@egebalikcilik.test' : 'mutfak@meyhanekaya.test',
  toAddresses: [direction === 'inbound' ? 'mutfak@meyhanekaya.test' : 'siparis@egebalikcilik.test'], ccAddresses: [], attachments: [],
  mailbox: direction === 'inbound' ? 'mutfak@meyhanekaya.test' : null, senderCheck: direction === 'inbound' ? 'passed' : null, signedBy: null, delivery: null, ...x,
})
const messages = [
  letter('l1', 'outbound', 96, 'Merhaba,\n\nCuma sabahı için levrek 18 kg, çipura 12 kg istiyoruz.\n\nDeniz Kaya\nMeyhane Kaya'),
  letter('l2', 'inbound', 92, 'Merhaba Deniz Bey, siparişinizi aldık. Kesin miktarı perşembe akşamı yazacağız.'),
  letter('l3', 'outbound', 60, 'Teşekkürler. Levrekleri 400-600 g arası seçebilir misiniz?'),
  letter('l4', 'inbound', 55, 'Tabii, not aldık.', { noReplyMarkedAt: ago(54) }),
  letter('l5', 'outbound', 30, 'Bir de 3 kg kalamar ekleyebilir miyiz?', { delivery: { state: 'delayed', at: ago(29), recipient: 'siparis@egebalikcilik.test', status: '4.4.1', said: null } }),
  letter('l6', 'outbound', 6, 'Çipura 12 kg şart, 9 kg yetmez. Karaburun teknesinden tamamlayabilir misiniz?', { status: 'RELAY_REFUSED', sentAt: null, aiGenerated: true }),
  letter('l7', 'inbound', 1.2, 'Merhaba,\n\nyarın sabah için levrek 14 kg olarak hazır, çipura ise en fazla 9 kg. Hava nedeniyle Karaburun tekneleri çıkmadı.\n\nLevrek 640 TL/kg, çipura 520 TL/kg, kalamar 890 TL/kg.\n\nOnaylarsanız 06:30 aracına yüklüyoruz.\n\nSaygılarımızla,\nNurettin Ege', {
    attachments: [
      { id: 'a1', filename: 'fiyat-teklifi-25-aralik-2026.pdf', mimeType: 'application/pdf', sizeBytes: 184_320, removedAt: null, fate: { state: 'ingested', documentId: uuid(700), documentRead: true, reason: null } },
      { id: 'a2', filename: 'levrek-kasa.jpg', mimeType: 'image/jpeg', sizeBytes: 1_920_441, removedAt: null, fate: { state: 'not_a_document', documentId: null, documentRead: true, reason: null } },
    ],
  }),
]
const thread = (house) => ({
  key: 'th-levrek', subject: threads[0].subject, person: { key: FISH, kind: 'vendor', providerId: uuid(1), name: PEOPLE[0][0] },
  order: { id: uuid(500), number: 'PO-2026-0418', status: 'NEGOTIATING' }, messages, before: null, waiting: true,
  attachmentsRead: true, heldMarksRead: true, notNow: null, notesRead: true, heldBy: null, alsoTo: ['muhasebe@egebalikcilik.test'],
  notes: [{ id: 'n1', body: 'Nurettin Bey telefonda 11 kg çipuraya çıkabileceğini söyledi.', createdAt: ago(0.8), writtenBy: { id: uuid(901), name: 'Ayşe Demirtaş' }, mine: false }],
  seenBy: [{ name: 'Ayşe Demirtaş', at: ago(0.9), current: true }, { name: 'Emre Şahin', at: ago(50), current: false }], house,
})

const drafts = [
  [500, 'PO-2026-0418', 'Levrek ve çipura', 0, 'COUNTER_OFFER'],
  [502, 'PO-2026-0411', 'Tam yağlı beyaz peynir (18 kg teneke)', 2, 'CLARIFICATION'],
  [506, 'PO-2026-0407', 'Antep fıstığı içi', 6, 'PRICE_INQUIRY'],
  [514, 'PO-2026-0399', 'Satsuma mandalina', 14, 'ACCEPTANCE_CONFIRM_REQUEST'],
].map(([o, orderNumber, wineName, p, emailType], i) => ({
  id: uuid(600 + i), orderId: uuid(o), providerId: uuid(p + 1), emailType, roundCount: i + 1, createdAt: ago(2 + i * 9),
  constraintFlags: i === 0 ? { warnings: [{ code: 'PRICE_ABOVE_TARGET', message: 'The price in this letter is 8% above your target for sea bass.', severity: 'warning' }] } : null,
  draftContent: 'Merhaba Nurettin Bey,\n\nLevrek 14 kg ve çipura 11 kg için onayımızı veriyoruz. Levreği 610 TL/kg üzerinden yapabilir misiniz? Çipura fiyatı uygundur.\n\n06:30 aracını bekliyoruz.\n\nSaygılarımızla,\n[Manager Name]',
  orderNumber, quantity: 25, quotedPrice: 640, wineName, providerName: PEOPLE[p][0], providerEmail: 'siparis@egebalikcilik.test', subject: `Re: ${orderNumber} hakkında`, sendRequest: null,
}))
const requests = [
  ['Emre Şahin', 3, 'Karşıyaka Fırıncılık', 'siparis@karsiyakafirin.test', 'Yılbaşı haftası ekmek miktarı', 'Merhaba,\n\n28 Aralık - 2 Ocak arasında günlük ekmek siparişimizi 60 adetten 85 adede çıkarmak istiyoruz.\n\nTeslimat 07:00 olabilir mi?\n\nTeşekkürler,\nEmre'],
  ['Merve Yıldırım', 26, 'Ankara Porselen', 'destek@ankaraporselen.test', 'Kırık çıkan 6 servis tabağı', 'Merhaba, 21 Aralık teslimatında 6 adet 27 cm servis tabağı kırık çıktı. Fotoğraflar ektedir. Değişim veya iade rica ederiz.'],
].map(([name, h, , to, subject, body], i) => ({
  id: uuid(800 + i), kind: 'house_letter', providerId: uuid(13 + i * 10), requestedBy: { userId: uuid(910 + i), name }, requestedAt: ago(h),
  payload: { providerId: uuid(13 + i * 10), to, subject, body, orderId: null, templateId: null }, state: 'waiting', undoneCount: i,
  lastSendFailure: i === 1 ? { reason: 'Gmail refused it: the address does not exist.', at: ago(20), releasedBy: { userId: uuid(901), name: 'Ayşe Demirtaş' }, count: 1 } : null,
}))
const houseDrafts = [
  ['Mey Diageo Satış ve Dağıtım', 'Kasım faturasındaki 3 koli farkı için alacak talebi', 'cari@meydiageo.test', 'credit', 20],
  ['Tire Süt Müstahsilleri Kooperatifi', 'Eksik teslim edilen 1 teneke peynir', null, 'credit', 26],
  ['Temizlik Dünyası Endüstriyel Ürünler Tic. Ltd. Şti.', 'Bulaşık makinesi deterjanı fiyat sorusu', 'satis@temizlikdunyasi.test', 'inquiry', 90],
].map(([providerName, subject, to, category, h], i) => ({
  id: uuid(850 + i), providerId: uuid(5 + i), providerName, orderId: null, subject, to, category, creditId: category === 'credit' ? uuid(870 + i) : null,
  body: 'Merhaba,\n\nEkteki faturada teslim aldığımızdan fazla miktar görünüyor. Fark için alacak dekontu rica ederiz.\n\nMeyhane Kaya', createdAt: ago(h),
}))
const history = Array.from({ length: 34 }, (_, i) => ({
  id: i === 5 ? 'l6' : uuid(1000 + i), orderId: null, providerId: uuid((i % 20) + 1), direction: i % 2 ? 'INBOUND' : 'OUTBOUND', emailType: i % 2 ? null : 'MANUAL_REPLY',
  status: i % 2 ? 'DRAFT' : 'SENT', roundCount: 1, createdAt: ago(i * 15 + 2), sentAt: ago(i * 15 + 2), draftContent: 'Merhaba…', bodyClipped: false,
  constraintFlags: i === 5 ? { hard: ['C-04'], annotating: [], soft_warnings: [], is_sensitive: false } : null, rollingSummary: null,
  relayRefusalReason: i === 5 ? 'The letter names a price above the ceiling you set for this order.' : null,
}))
const sender = {
  kind: 'house_mailbox', address: 'mutfak@meyhanekaya.test', sendable: true, ceremony: 'undo', undoMs: 30_000, words: 'Letters leave from mutfak@meyhanekaya.test.', missing: [],
  deployment: { address: 'house@wineops.test', refusedBecause: 'This mailbox belongs to the deployment, not to this house.' },
  subdomain: { provisioned: false, tier: 'paid', words: 'Not provisioned.' }, categories: [], grant: null,
  conversation: { where: 'house_mailbox', words: 'Letters and answers run through mutfak@meyhanekaya.test.', answerReachesMail: true },
  reader: { granted: true, enabled: true, lastReadAt: ago(0.1), lastError: null, bookAddresses: 22, mailbox: 'mutfak@meyhanekaya.test', mailboxes: 1, push: null },
  sendOrAsk: { readable: true, maySend: true, mode: 'send', basis: 'owner', grant: null, sentence: null }, dispatcher: null,
}

/** Shared by every communications.* fixture: one house, several places in it. */
export function mail({ path, method, query, house, user }) {
  if (method !== 'GET') return path === '/mail/thread/seen' ? { seen: true } : undefined
  // Chosen once, so the first sign-in theme question does not cover the page.
  if (path === `/users/${user.userId}/preferences`) return { preferences: { ground: 'paper' } }
  if (path === '/communications/letters/signature') return { address: query.get('address'), body: 'Deniz Kaya\nMeyhane Kaya, Alsancak', updatedAt: ago(900) }
  if (path === '/communications/letters/queued') return { queued: [] }
  if (path === '/communications/letters/book') {
    return { entries: people.filter((p) => p.providerId && p.name).map((p, i) => ({ providerId: p.providerId, providerName: p.name, contactName: i % 3 ? null : 'Nurettin Ege', email: `siparis${i || ''}@egebalikcilik.test`, source: i % 3 ? 'provider' : 'contact' })) }
  }
  if (path === '/communications/letters/templates') {
    return { templates: ['Fiyat sorusu', 'Eksik teslimat bildirimi', 'Teslim saatini teyit et', 'Yıl sonu cari mutabakatı'].map((name, i) => ({ id: uuid(980 + i), name, subject: `${name} - Meyhane Kaya`, body: 'Merhaba {{vendor_name}},\n\nGüncel birim fiyatlarınızı bugün paylaşabilir misiniz?\n\nTeşekkürler', category: null, mergeFields: [{ key: 'vendor_name' }], lastEditedBy: 'Ayşe Demirtaş', lastEditedAt: ago(300 + i * 100), lastUsedAt: i ? null : ago(70) })) }
  }
  if (path === '/mail/summary') {
    return {
      waitingPeople: people.filter((p) => p.waiting).length, oldestWaitAt: ago(78), inToday: 6, outToday: 3, zone: { zone: 'Europe/Istanbul', source: 'house' }, inLast30: 148, heldAtDoor: 1,
      doors: { houseMailbox: { lastStoredAt: ago(1.2) }, whatsapp: { lastStoredAt: ago(29) }, mudavymMail: { lastStoredAt: null } }, address: { configured: true, address: 'r-6f1c2b1e@in.mudavym.com' },
    }
  }
  if (path === '/mail/people') {
    const kind = query.get('kind')
    const list = people.filter((p) => (!kind || p.kind === kind) && (query.get('waiting') !== 'true' || p.waiting) && (query.get('awaiting') !== 'true' || p.awaitingSince))
    return { people: list, next: 'older', storedKinds: ['vendor', 'team', 'guest'] }
  }
  if (path === '/mail/threads') {
    const person = people.find((p) => p.key === query.get('with')) ?? people[0]
    return { person: { key: person.key, kind: person.kind, providerId: person.providerId, name: person.name }, threads: person.key === FISH ? threads : threads.slice(0, 1), next: null }
  }
  if (path === '/mail/thread') return thread(house)
  if (path === '/mail/thread/writing') return { writers: [{ name: 'Ayşe Demirtaş', since: ago(0.02) }] }
  if (path === '/mail/reminders') return []
  if (path === '/mail/person') {
    return {
      key: FISH, zone: 'Europe/Istanbul', lettersWithNoAddress: 4,
      writesFrom: [{ address: 'siparis@egebalikcilik.test', letters: 41, lastAt: ago(1.2) }, { address: 'nurettin.ege@egebalikcilik.test', letters: 6, lastAt: ago(400) }],
      writesTo: [{ address: 'mutfak@meyhanekaya.test', letters: 47, lastAt: ago(1.2) }],
      vendor: { providerId: uuid(1), openOrders: 2, contacts: [{ name: 'Nurettin Ege', email: 'siparis@egebalikcilik.test', phone: '+90 232 555 01 14', role: 'Satış', primary: true }, { name: 'Gülşen Ege', email: null, phone: '+90 532 555 77 08', role: 'Muhasebe', primary: false }] },
    }
  }
  if (path === '/communications/letters/sender') return sender
  if (path === '/communications/letters/requests') return { requests, viewer: { userId: uuid(1), mayDecline: true } }
  if (path === '/communications/letters/drafts') return { drafts: houseDrafts }
  if (path === '/communications/mail-setup') {
    return {
      canChange: true, senders: { failed: null, chosenConnectionId: 'c1', choices: [{ connectionId: 'c1', address: 'mutfak@meyhanekaya.test', personName: 'Deniz Kaya', mine: true, chosen: true, sending: true }] },
      arrival: { domainReady: true, address: 'r-6f1c2b1e@in.mudavym.com', failed: null }, testLetter: { failed: null, latest: null, lastArrival: null }, notices: { failed: null, old: [] },
    }
  }
  if (path === '/procurement/conversations/active') return drafts
  if (path === '/procurement/conversations/history') return history
  const draftOf = /^\/procurement\/orders\/([^/]+)\/draft$/.exec(path)
  if (draftOf) return { draft: { ...drafts[0], send_request: null }, sendOrAsk: sender.sendOrAsk }
  if (path === '/senders/reputation') {
    return [['egebalikcilik.test', true, 41, 0, 0], ['kavaklidere.test', false, 12, 0, 1], ['toptanfirsat.test', false, 0, 2, 6]].map(([domain, trusted, completed_orders, injection_signals, spam_signals], i) => ({
      id: uuid(950 + i), domain, provider_id: i < 2 ? uuid(i + 1) : null, trusted, suspended: i === 2, suspended_reason: i === 2 ? 'spam' : null, injection_signals, spam_signals, completed_orders, score: 0, updated_at: ago(30 * (i + 1)),
    }))
  }
  if (path === '/prospects') {
    return [['Bozcaada Bağ Evi', 'info@bozcaadabagevi.test', '2027 rekoltesi ön sipariş teklifi', null], ['Tire Süt Kooperatifi', 'tiresut@posta.test', 'Fatura', 'sender_unconfirmed'], [null, 'teklif@toptanfirsat.test', 'YILBAŞI FIRSATI: endüstriyel mutfak ekipmanlarında %60’a varan indirimler', null]].map(([sender_name, sender_email, subject, held_reason], i) => ({
      id: uuid(970 + i), restaurant_id: house, domain: sender_email.split('@')[1], sender_email, sender_name, subject, snippet: subject, body_preview: subject, capture_reason: 'offer', held_reason,
      has_attachments: i < 2, attachments: [], message_count: i + 1, status: 'new', first_seen_at: ago(40 + i * 20), last_seen_at: ago(10 + i * 20),
    }))
  }
  return undefined
}

export const personKey = FISH
export default { route: '/communications', now: NOW, api: mail, ready: '[data-testid=mail-person]' }
