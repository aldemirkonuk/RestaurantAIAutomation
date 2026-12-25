import type { Role } from "../../auth/guards/roles.guard";
import { classRefusalLine } from "../../ask-readings/bound-reply";
import { READING_CATALOGUE } from "../../ask-readings/reading-catalogue";
import { DataClass, hiddenClasses, policyFor, policyRoleFor } from "../../ask-readings/reading-data-classes";
import type { ReadingId } from "../../ask-readings/reading.types";
import { LEARNED } from "./learned-phrasings";

/**
 * Everything the assistant can do, in one list. The matcher, the model prompts
 * and the menus on the site are all made from it, so adding an entry here is
 * what teaches the assistant something new.
 *
 *   view     opens a page in a given state. Writes nothing, runs at once.
 *   reading  answers with the house's own numbers. Writes nothing.
 *   propose  prepares a change and stops. A person seals or saves it.
 */
export type ParamSpec =
  | { type: "date" | "month" | "days" | "text" | "number"; about: string; required?: boolean }
  | { type: "choice"; about: string; choices: readonly string[]; required?: boolean };
export type ParamValue = string | number;
export type Params = Record<string, ParamValue>;
/** A way of asking; with params when the words themselves say them. */
export type Phrase = string | readonly [string, Params];

interface Base {
  id: string;
  title: string;
  /** What it does, in the words the model and the menus are given. */
  about: string;
  /** One request a person could type for it. */
  example: string;
  params: Record<string, ParamSpec>;
  phrases: readonly Phrase[];
  /**
   * Whole requests with a hole in them: `{q}` takes words, `{n}` a number,
   * `{u}` a bottle or case word; `a|b` either word, `?a` a word that may be left out.
   */
  templates?: readonly Phrase[];
  /** Templates too loose to go by unless a date was said as well: "add gin" could be the menu, "add a tasting on Friday" is not. */
  datedTemplates?: readonly Phrase[];
}
export interface ViewCapability extends Base {
  kind: "view";
  minRole?: "manager" | "owner";
  href(params: Params): string;
  /** What the page shows, after "Opened". */
  shows?(params: Params): string;
  /** What the page does not do from its address yet, said so the person does it there. */
  leftToDo?(params: Params): string;
}
export interface ReadingCapability extends Base {
  kind: "reading";
  /** `books` is a Reading of READING_CATALOGUE; `figures` an existing service's number. */
  engine: "books" | "figures";
  readingId?: ReadingId;
  classes: readonly DataClass[];
}
export interface ProposeCapability extends Base {
  kind: "propose";
  /** Unset for the sealed ones: anyone may draft, and the seal itself asks for an owner or a manager. */
  minRole?: "manager" | "owner";
  /** `seal`: a card the person seals (/ask-ai). `form`: a filled-in form the person saves. */
  heldBy: "seal" | "form";
  /** The action `ask-ai-actions.ts` validates, for the sealed ones, and the shape the model is given. */
  action?: "reorder" | "vendor_draft";
  actionShape?: string;
}
export type Capability = ViewCapability | ReadingCapability | ProposeCapability;

const query = (path: string, params: Record<string, ParamValue | undefined>): string => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") q.set(k, String(v));
  const s = q.toString();
  return s ? `${path}${path.includes("?") ? "&" : "?"}${s}` : path;
};
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const dayWords = (iso: ParamValue) => {
  const [y, m, d] = String(iso).split("-").map(Number);
  return `${d} ${MONTH[m - 1]} ${y}`;
};
export const monthWords = (month: ParamValue) => {
  const [y, m] = String(month).split("-").map(Number);
  return `${MONTH[m - 1]} ${y}`;
};

const view = (v: Omit<ViewCapability, "kind" | "params" | "href"> & { path?: string; params?: ViewCapability["params"]; href?: ViewCapability["href"] }): ViewCapability => {
  const { path, ...rest } = v;
  return { ...rest, kind: "view", params: v.params ?? {}, href: v.href ?? (() => path as string) };
};

/** The page draws four windows; the shortest that covers what was asked. */
const reportDays = (days: ParamValue | undefined) => (days === undefined ? undefined : [7, 30, 90, 365].find((d) => d >= Number(days)) ?? 365);
const STATIONS = ["pending", "approved", "ordered", "delivered", "recurring"] as const;
const CHIPS = { out: "out of stock", below: "below par", count: "count due", dead: "dead stock" } as const;
const REGISTERS = ["wines", "beer", "whiskey", "cocktails", "spirits", "non_alcoholic", "soft_drinks"] as const;
const REGISTER_PATH: Record<string, string> = { wines: "/wines", beer: "/beer", whiskey: "/whiskey", cocktails: "/cocktails", spirits: "/spirits", non_alcoholic: "/non-alcoholic", soft_drinks: "/soft-drinks" };

export const VIEWS: readonly ViewCapability[] = [
  view({
    id: "view.dashboard", title: "Dashboard", about: "The day's overview; with a day or a month, that day's or month's sales on the sales calendar", example: "sales yesterday",
    params: { day: { type: "date", about: "a day gone by" }, month: { type: "month", about: "a month gone by" } },
    href: (p) => query("/", { day: p.day, month: p.day ? undefined : p.month }),
    shows: (p) => (p.day ? `sales on ${dayWords(p.day)}` : p.month ? `sales in ${monthWords(p.month)}` : ""),
    phrases: ["dashboard", "home", "home page", "main page", "overview", "ana sayfa", "anasayfa", "pano", "genel bakış"],
  }),
  view({
    id: "view.calendar", title: "Calendar", about: "The house calendar, on a day if one is named", example: "show the calendar for tomorrow",
    params: { date: { type: "date", about: "the day to show" } },
    href: (p) => query("/calendar", { date: p.date }),
    // The calendar does not read `?date=` yet, so nobody is told the day is on screen.
    leftToDo: (p) => (p.date ? `Go to ${dayWords(p.date)} there.` : ""),
    phrases: ["calendar", "calendar look", "day book", "takvim", "ajanda"],
  }),
  view({
    id: "view.orders", title: "Orders", about: "The order book, at a station if one is named", example: "orders waiting for approval",
    params: { station: { type: "choice", about: "where the orders stand", choices: STATIONS } },
    href: (p) => query("/orders", { station: p.station }),
    shows: (p) => (p.station ? String(p.station) : ""),
    phrases: [
      "orders", "order list", "purchase orders", "siparişler", "sipariş listesi",
      ["pending orders", { station: "pending" }], ["orders waiting for approval", { station: "pending" }], ["orders to approve", { station: "pending" }], ["onay bekleyen siparişler", { station: "pending" }],
      ["approved orders", { station: "approved" }], ["onaylanan siparişler", { station: "approved" }],
      ["orders sent to vendors", { station: "ordered" }],
      ["delivered orders", { station: "delivered" }], ["teslim edilen siparişler", { station: "delivered" }],
      ["recurring orders", { station: "recurring" }], ["repeating orders", { station: "recurring" }], ["düzenli siparişler", { station: "recurring" }],
    ],
  }),
  view({
    id: "view.new_order", title: "New order", about: "A blank order form, for an order with no item named", example: "start a new order", path: "/orders?new=1", minRole: "manager",
    phrases: ["new order", "start order", "create order", "create purchase order", "place an order", "yeni sipariş", "sipariş oluştur", "sipariş vermek"],
  }),
  view({
    id: "view.receiving", title: "Receiving", about: "Taking in a delivery at the door", example: "a delivery just arrived", path: "/receiving",
    phrases: ["receiving", "receive a delivery", "delivery arrived", "truck arrived", "check in a delivery", "goods in", "teslim alma", "mal kabul", "mal geldi", "teslimat geldi"],
  }),
  view({
    id: "view.inventory", title: "Inventory", about: "The stock list, searched or narrowed", example: "find olive oil in stock",
    params: { q: { type: "text", about: "a name to search for" }, chip: { type: "choice", about: "out, below par, count due, or dead stock", choices: Object.keys(CHIPS) } },
    href: (p) => query("/inventory", { chip: p.chip, q: p.q }),
    shows: (p) => [p.chip ? CHIPS[p.chip as keyof typeof CHIPS] : "", p.q ? `searching for ${p.q}` : ""].filter(Boolean).join(", "),
    phrases: [
      "inventory", "stock", "stock list", "envanter", "stok", "stok listesi", "stoklar",
      ["out of stock", { chip: "out" }], ["ran out", { chip: "out" }], ["run out of", { chip: "out" }], ["biten ürünler", { chip: "out" }], ["tükenen ürünler", { chip: "out" }],
      ["items below par", { chip: "below" }], ["par altı ürünler", { chip: "below" }],
      ["dead stock", { chip: "dead" }], ["ölü stok", { chip: "dead" }],
      ["count due", { chip: "count" }], ["items to count", { chip: "count" }], ["needs counting", { chip: "count" }], ["sayım bekleyen", { chip: "count" }],
    ],
    templates: [
      "find|search|look ?up ?for {q} in stock|inventory", "search|check ?the stock|inventory for {q}", "find|search ?for {q}",
      "stokta|envanterde|stoklarda {q} ara|bul", "{q} ara|bul",
    ],
  }),
  view({ id: "view.menu", title: "Menu", about: "The house's menu", example: "open the menu", path: "/menu", phrases: ["menu", "menü", "menu page"] }),
  view({ id: "view.dishes", title: "Dishes", about: "Dishes and their recipes", example: "show me the recipes", path: "/dishes", phrases: ["dishes", "recipes", "recipe list", "food list", "yemekler", "tarifler", "reçeteler"] }),
  view({
    id: "view.cellar", title: "Cellar", about: "The drinks registers: wines, beer, whiskey, cocktails, spirits, soft drinks", example: "show me the wine list",
    params: { register: { type: "choice", about: "which drinks", choices: REGISTERS } },
    href: (p) => (p.register ? REGISTER_PATH[p.register] : "/cellar"),
    shows: (p) => (p.register ? String(p.register).replace(/_/g, " ") : ""),
    phrases: [
      "cellar", "drinks list", "mahzen", "kav", "içecekler",
      ["wines", { register: "wines" }], ["wine list", { register: "wines" }], ["şaraplar", { register: "wines" }], ["şarap listesi", { register: "wines" }],
      ["beer", { register: "beer" }], ["biralar", { register: "beer" }],
      ["whiskey", { register: "whiskey" }], ["whisky", { register: "whiskey" }], ["viskiler", { register: "whiskey" }],
      ["cocktails", { register: "cocktails" }], ["kokteyller", { register: "cocktails" }],
      ["spirits", { register: "spirits" }], ["distile içkiler", { register: "spirits" }],
      ["soft drinks", { register: "soft_drinks" }], ["meşrubatlar", { register: "soft_drinks" }],
      ["non alcoholic drinks", { register: "non_alcoholic" }], ["alkolsüz içecekler", { register: "non_alcoholic" }],
    ],
  }),
  view({ id: "view.vendors", title: "Vendors", about: "The vendors the house buys from", example: "open vendors", path: "/vendors", phrases: ["vendors", "suppliers", "supplier list", "tedarikçiler", "tedarikçi listesi"] }),
  view({
    id: "view.vendor_scorecard", title: "Vendor scorecard", about: "How each vendor performs: on time, lead time, spend", example: "which vendors deliver on time", path: "/vendors?view=scorecard",
    phrases: ["vendor scorecard", "vendor performance", "supplier reliability", "supplier deliver on time", "tedarikçi karnesi", "tedarikçi performansı"],
  }),
  view({ id: "view.add_vendor", title: "Add a vendor", about: "A blank form for a new vendor", example: "add a vendor", path: "/vendors?add=1", minRole: "manager", phrases: ["add vendor", "new vendor", "add supplier", "new supplier", "tedarikçi ekle", "yeni tedarikçi"] }),
  view({ id: "view.vendor_prices", title: "Vendor prices", about: "The same goods priced by each vendor", example: "compare supplier prices", path: "/vendor-prices", minRole: "manager", phrases: ["vendor prices", "supplier prices", "compare prices", "best price", "cheapest vendor", "tedarikçi fiyatları", "fiyat karşılaştırma"] }),
  view({ id: "view.promotions", title: "Promotions", about: "Offers vendors have sent", example: "any deals from vendors", path: "/promotions", minRole: "manager", phrases: ["promotions", "vendor offers", "deals", "discounts", "promosyonlar", "kampanyalar", "indirimler"] }),
  view({ id: "view.receipts", title: "Receipts", about: "Invoices and receipts", example: "show me the invoices", path: "/receipts", phrases: ["receipts", "invoices", "bills", "faturalar", "fişler", "irsaliyeler"] }),
  view({ id: "view.credits", title: "Credits", about: "What vendors owe the house", example: "which vendors owe us credit", path: "/receipts?tab=credits", minRole: "manager", phrases: ["credits", "credit notes", "vendors owe us", "alacaklar", "iadeler"] }),
  view({ id: "view.documents", title: "Documents & Reports", about: "Files and saved reports", example: "open documents", path: "/documents-reports", phrases: ["documents", "files", "saved reports", "belgeler", "dosyalar"] }),
  view({
    id: "view.reports", title: "Reports", about: "Analytics: sales, menu, spend and stock charts, over 7, 30, 90 or 365 days", example: "reports for the last 90 days",
    params: { days: { type: "days", about: "7, 30, 90 or 365" } },
    href: (p) => query("/reports", { days: reportDays(p.days) }),
    shows: (p) => (p.days ? `last ${reportDays(p.days)} days` : ""),
    phrases: ["reports", "report", "analytics", "charts", "statistics", "raporlar", "analizler", "grafikler"],
  }),
  view({
    id: "view.logs", title: "Logs", about: "Who changed what, by day", example: "who changed what today",
    params: { date: { type: "date", about: "the day to show" } },
    href: (p) => query("/logs", { date: p.date }),
    shows: (p) => (p.date ? dayWords(p.date) : ""),
    phrases: ["logs", "activity log", "audit log", "history of changes", "who changed what", "kayıtlar", "işlem kayıtları"],
  }),
  view({ id: "view.team", title: "Team", about: "People, shifts and the week's schedule", example: "show the staff schedule", path: "/team", phrases: ["team", "staff", "staff schedule", "shifts", "rota", "roster", "ekip", "personel", "vardiyalar", "vardiya çizelgesi"] }),
  view({
    id: "view.messages", title: "Messages", about: "The house's mail and letters, searched if words are named", example: "search mail for refund",
    params: { q: { type: "text", about: "words to search for" } },
    href: (p) => query("/communications?tab=mail", { q: p.q }),
    shows: (p) => (p.q ? `searching for ${p.q}` : ""),
    phrases: ["messages", "inbox", "mail", "emails", "communications", "mesajlar", "gelen kutusu", "e-postalar", "mailler"],
    templates: ["search|find ?the ?my mail|emails|messages|inbox for|about|from {q}", "mailde|maillerde|mesajlarda|e-postalarda {q} ara|bul"],
  }),
  view({ id: "view.notifications", title: "Notifications", about: "What the house was told", example: "show my alerts", path: "/notifications", phrases: ["notifications", "alerts", "bildirimler", "uyarılar"] }),
  view({ id: "view.recommendations", title: "Recommendations", about: "What Mudavym suggests doing", example: "what do you recommend", path: "/recommendations", phrases: ["recommendations", "suggestions", "what you recommend", "öneriler", "tavsiyeler", "ne önerirsin"] }),
  view({ id: "view.settings", title: "Settings", about: "The house's settings", example: "open settings", path: "/settings", phrases: ["settings", "preferences", "change settings", "ayarlar", "tercihler"] }),
  view({ id: "view.profile", title: "Profile", about: "Your own account and password", example: "change my password", path: "/profile", phrases: ["profile", "my account", "change password", "profil", "hesabım", "şifre değiştir"] }),
  view({ id: "view.help", title: "Help", about: "Help and support", example: "I need help", path: "/help", phrases: ["help", "support", "need help", "yardım", "destek"] }),
];

const DAYS: ParamSpec = { type: "days", about: "how many days back, today included; 30 when not said" };

const FIGURES: readonly ReadingCapability[] = [
  { kind: "reading", engine: "figures", id: "figures.sales", title: "Sales", about: "What the till took over a window ending today", example: "sales this week", classes: ["money", "sales"], params: { days: DAYS },
    phrases: ["sales", "revenue", "turnover", "takings", "satışlar", "ciro", "hasılat"], templates: ["how much ?money did ?we sell|make|take|earn", "what did we sell|make|take|earn ?in", "ne kadar sattık|kazandık", "how did we do", "how are|is business|things|trade", "işler nasıl"] },
  { kind: "reading", engine: "figures", id: "figures.top_items", title: "Best sellers", about: "The drinks that sell most, by bottles a day", example: "what sells best", classes: ["sales"], params: { days: DAYS },
    phrases: ["best sellers", "top sellers", "top selling items", "sell best", "sell most", "most popular", "en çok satan", "en çok sattık", "en popüler"] },
  { kind: "reading", engine: "figures", id: "figures.slow_items", title: "Slow items", about: "The drinks that sell least, by bottles a day", example: "what isn't selling", classes: ["sales"], params: { days: DAYS },
    phrases: ["slow movers", "slow items", "worst sellers", "sell least", "not selling", "isn't selling", "en az satan", "satılmayan", "satmıyor"] },
  { kind: "reading", engine: "figures", id: "figures.vendor_spend", title: "Spend by vendor", about: "What the house paid each vendor over the last year", example: "spend by vendor", classes: ["money", "suppliers"], params: {},
    phrases: ["spend by vendor", "vendor spend", "supplier spending", "spend with supplier", "buy most from", "tedarikçi harcamaları", "kimden alıyoruz", "tedarikçiye ödedik"] },
  { kind: "reading", engine: "figures", id: "figures.price_changes", title: "Price changes", about: "Goods whose price moved on verified invoices, and what that cost", example: "which prices went up", classes: ["money", "suppliers"],
    params: { days: DAYS, day: { type: "date", about: "one day gone by" }, month: { type: "month", about: "one month" } },
    phrases: ["price changes", "price increases", "prices went up", "more expensive", "raise prices", "fiyat değişiklikleri", "fiyatı artan", "fiyatlar yükseldi", "zam"] },
  { kind: "reading", engine: "figures", id: "figures.on_shift", title: "Who is on shift", about: "The people scheduled on a day", example: "who is working today", classes: ["people"], params: { date: { type: "date", about: "the day; today when not said" } },
    phrases: ["who is working", "who works", "who is on shift", "staff on", "anyone off", "kim çalışıyor", "kim vardiyada", "vardiyada kimler"] },
  { kind: "reading", engine: "figures", id: "figures.notifications", title: "Unread notifications", about: "How many notifications you have not read", example: "how many notifications do I have", classes: [], params: {},
    phrases: ["how many notifications", "unread notifications", "unread alerts", "waiting for me", "okunmamış bildirim", "kaç bildirim"] },
];

/** Other ways people ask for each Reading of the books; its own question is always one. */
const BOOK_ASKS: Partial<Record<ReadingId, Pick<Base, "phrases" | "templates"> & { example?: string }>> = {
  "inventory.position": { example: "how much house red do we have", phrases: [], templates: ["how much|many ?{u} ?of {q} ?do ?we have|got", "how much|many ?of {q} is|are left", "do we have ?any {q}", "kaç {u} {q} var|kaldı", "elimizde ne kadar {q} var|kaldı", "ne kadar {q} var|kaldı"] },
  "inventory.locations": { phrases: [], templates: ["where is|are {q} ?stored|kept", "where do we keep|store {q}", "{q} nerede ?duruyor"] },
  "inventory.movements": { example: "stock movements for the Barolo", phrases: [], templates: ["?what stock|inventory movements|changes for|of {q}", "{q} stok hareketleri"] },
  "orders.lines": { example: "what is in order 1042", phrases: [], templates: ["what|whats ?is in ?purchase order {q}", "{q} siparişinde ne var"] },
  "receipts.verified_line": { example: "last receipt for the Barolo", phrases: [], templates: ["last|latest ?verified receipt|invoice for|of {q}", "{q} son faturası"] },
  "sales.consumption": { example: "how much gin did we use", phrases: [], templates: ["how much|many ?of {q} did we use|used|pour|sell", "ne kadar {q} kullandık|sattık"] },
  "inventory.low_stock": { phrases: ["low stock", "running low", "need to reorder", "below par", "azalan ürünler", "stok azaldı", "sipariş vermemiz gerekenler"] },
  "inventory.in_transit": { phrases: ["stock in transit", "stock on the way", "yoldaki ürünler"] },
  "orders.open": { phrases: ["which orders open", "orders still open", "açık siparişler"], templates: ["what|whats ?is on order"] },
  "orders.due_today": { phrases: [["deliveries today", {}], ["delivered today", {}], "today's deliveries", "bugünkü teslimatlar", "bugün ne geliyor"] },
  "orders.late_deliveries": { phrases: ["late deliveries", "late orders", "overdue deliveries", "geciken teslimatlar", "geciken siparişler"] },
  "documents.waiting": { phrases: ["documents need review", "documents waiting", "invoices to check", "bekleyen belgeler", "incelenecek belgeler"] },
  "goals.targets": { phrases: ["targets", "goals", "hedefler"] },
  "calendar.upcoming": { phrases: ["upcoming events", "events coming up", "yaklaşan etkinlikler"], templates: ["what|whats ?is on|happening|planned", "ne var"] },
  "sales.check_activity": { phrases: ["how many covers", "how many tables served", "how many checks", "how many guests", "how many customers", "kaç misafir", "kaç müşteri", "kaç kişi ağırladık", "kaç masa"] },
  "vendors.active": { phrases: ["which vendors active"] },
};

export const READINGS: readonly ReadingCapability[] = [
  ...READING_CATALOGUE.map((r): ReadingCapability => ({
    kind: "reading", engine: "books", id: `read.${r.id}`, readingId: r.id, title: r.title, about: r.question, example: BOOK_ASKS[r.id]?.example ?? r.question, classes: r.classes,
    params: {
      ...(r.subject === "none" ? {} : { subject: { type: "text", about: r.subject === "order" ? "the order number" : "the item's name", required: true } as ParamSpec }),
      ...(r.window ? { days: { type: "days", about: "the period" } as ParamSpec } : {}),
    },
    phrases: [...(r.subject === "none" ? [r.question] : []), ...(BOOK_ASKS[r.id]?.phrases ?? [])],
    templates: BOOK_ASKS[r.id]?.templates,
  })),
  ...FIGURES,
];

export const PROPOSALS: readonly ProposeCapability[] = [
  {
    kind: "propose", id: "propose.reorder", title: "Order stock", about: "Reorder stock", example: "order 12 bottles of gin", heldBy: "seal", action: "reorder",
    actionShape: '{"family":"procurement","actionType":"reorder","payload":{"inventoryId":"<uuid from CANDIDATES.inventory>","providerId":"<uuid from CANDIDATES.providers>","quantity":<integer>,"unitType":"<optional>"}}',
    params: { item: { type: "text", about: "what to order", required: true }, quantity: { type: "number", about: "how many" } },
    phrases: [],
    templates: ["order|reorder|buy|restock ?another ?more ?{n} ?more ?{u} ?of ?the {q}", "we need ?{n} more ?{u} ?of {q}", "{n} ?{u} {q} sipariş ?et|ver", "{q} sipariş et|ver"],
  },
  {
    kind: "propose", id: "propose.vendor_draft", title: "Write to a vendor", about: "Draft a vendor reply on an existing order", example: "write to a vendor about a late delivery", heldBy: "seal", action: "vendor_draft",
    actionShape: '{"family":"communications","actionType":"vendor_draft","payload":{"orderId":"<uuid from CANDIDATES.orders>","instruction":"<what the reply should say>"}}',
    params: { vendor: { type: "text", about: "who to write to", required: true } },
    phrases: ["write to vendor", "message a vendor", "email a supplier", "draft a message", "write a message", "tedarikçiye mesaj yaz", "mesaj yaz", "mail yaz"],
    templates: [
      "write|reply|email|mail|message|text to ?the {q}", "email|mail|message|text ?the {q}", "write|reply to ?the {q} about|asking|regarding|saying|that|for|to *", "email|mail|message|text ?to ?the {q} about|asking|regarding|saying|that|for|to *",
      "draft|write|prepare|compose ?a ?an message|email|mail|letter|note to|for ?the {q}", "draft|write|prepare|compose ?a ?an message|email|mail|letter|note to|for ?the {q} about|asking|regarding|saying|that|to *",
      "ask {q} when|if|about|for|whether|to|why|how|where *",
      "{q} mesaj|mail|e-posta yaz|hazirla|taslagi",
    ],
  },
  {
    kind: "propose", id: "propose.calendar_event", title: "Add to the calendar", about: "Fill in a calendar entry; it is saved by you", example: "add a tasting on 14 January", heldBy: "form",
    params: { title: { type: "text", about: "what it is" }, date: { type: "date", about: "the day" } },
    phrases: ["add event", "add event to calendar", "new event", "add to calendar", "etkinlik ekle", "takvime ekle", "takvime etkinlik ekle"],
    templates: ["add|put|schedule|book ?a ?an ?the {q} to|on|in ?the calendar", "schedule|book ?a ?an ?the {q}", "takvime {q} ekle|koy|yaz"],
    datedTemplates: ["add|put ?a ?an ?the {q}", "{q} ekle|koy|yaz"],
  },
];

export const CAPABILITIES: readonly Capability[] = [...VIEWS, ...READINGS, ...PROPOSALS];
const BY_ID = new Map(CAPABILITIES.map((c) => [c.id, c]));
export const capabilityById = (id: string): Capability | undefined => BY_ID.get(id);

/** Every way of asking for one capability, the learned ones included. */
export function phrasesOf(c: Capability, learned = LEARNED): readonly Phrase[] {
  return [...c.phrases, ...(learned.phrases[c.id] ?? [])];
}

const RANK: Record<string, number> = { staff: 0, manager: 1, owner: 2 };

/** Why this role is not given this capability, in one line; null when it is. The services refuse on their own too. */
export function refusalFor(c: Capability, role: string | null | undefined): string | null {
  if (c.kind === "reading") {
    const policy = policyFor(role);
    const hidden = hiddenClasses(c.classes, policy);
    return hidden.length ? classRefusalLine(hidden) : null;
  }
  const row: Role = policyRoleFor(role);
  if (c.minRole && (RANK[row] ?? 0) < RANK[c.minRole])
    return c.minRole === "owner" ? "Only the owner can do this." : "Only owners and managers can do this.";
  return null;
}

/** What this role can ask for. The model prompts and the site's menus are both made from this list. */
export function capabilitiesFor(role: string | null | undefined): Capability[] {
  return CAPABILITIES.filter((c) => refusalFor(c, role) === null);
}

/** The sealed proposals as the /ask-ai prompt lists them. */
export function sealedActionLines(): string {
  return PROPOSALS.filter((p) => p.heldBy === "seal").map((p, i) => `${i + 1}. ${p.about}\n   ${p.actionShape}`).join("\n\n");
}

/** What the question picker is told can be opened or read outside the Readings, with a few ways people ask. */
export function promptCapabilities(role: string | null | undefined, learned = LEARNED) {
  return capabilitiesFor(role)
    .filter((c) => c.kind === "view" || (c.kind === "reading" && c.engine === "figures") || (c.kind === "propose" && c.heldBy === "form"))
    .map((c) => ({
      id: c.id,
      does: c.about,
      ...(Object.keys(c.params).length ? { params: Object.fromEntries(Object.entries(c.params).map(([k, p]) => [k, p.type === "choice" ? p.choices.join("|") : p.type])) } : {}),
      asked: [c.example, ...(learned.phrases[c.id] ?? []).slice(0, 4)],
    }));
}

/** Params from outside (a model, a client) kept only when this capability takes them and they are well formed. */
export function cleanParams(c: Capability, raw: unknown): Params {
  const out: Params = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, spec] of Object.entries(c.params)) {
    const v = (raw as Record<string, unknown>)[key];
    if (v === undefined || v === null || v === "") continue;
    if (spec.type === "days" || spec.type === "number") {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 1 && n <= (spec.type === "days" ? 365 : 100_000)) out[key] = n;
    } else if (typeof v !== "string") continue;
    else if (spec.type === "date") {
      if (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))) out[key] = v;
    } else if (spec.type === "month") {
      if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) out[key] = v;
    } else if (spec.type === "choice") {
      if (spec.choices.includes(v)) out[key] = v;
    } else out[key] = v.trim().slice(0, 200);
  }
  return out;
}
