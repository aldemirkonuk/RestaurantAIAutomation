// Written by scripts/assistant_loop. Change it by running the loop, or undo a
// change with `node scripts/assistant_loop/run.mjs undo`.
export interface LearnedPhrasings {
  /** Extra ways of asking, by capability id. */
  phrases: Record<string, string[]>;
  /** A word people use, and the word the catalogue uses. */
  aliases: Record<string, string>;
}
export const LEARNED: LearnedPhrasings = {
  "phrases": {
    "view.vendor_scorecard": [
      "how reliable suppliers",
      "tedarikci puanlari",
      "tedarikci puanlarini",
      "supplier rating",
      "supplier ratings"
    ],
    "figures.on_shift": [
      "who rostered",
      "who covers",
      "who covers",
      "kimler geliyor"
    ],
    "figures.sales": [
      "gelirimiz kadar",
      "gelir",
      "income",
      "kasada"
    ],
    "figures.slow_items": [
      "bottles gathering dust",
      "kimsenin almadigi",
      "drinks nobody buys",
      "unpopular items",
      "what gathering dust"
    ],
    "read.goals.targets": [
      "amaclar",
      "milestones"
    ],
    "read.inventory.low_stock": [
      "eksikleri",
      "nearly finished stock",
      "bitmek uzere",
      "stock nearly finished"
    ],
    "read.orders.open": [
      "undelivered purchase orders",
      "outstanding purchase orders"
    ],
    "view.inventory": [
      "kileri",
      "warehouse",
      "storage"
    ],
    "view.logs": [
      "who edited things",
      "islem gecmisi",
      "islem gecmisini",
      "audit trail"
    ],
    "view.messages": [
      "letters",
      "post box",
      "postalari"
    ],
    "view.notifications": [
      "ikazlar",
      "warnings"
    ],
    "view.orders": [
      "purchasing",
      "satin alma",
      "procurement"
    ],
    "view.promotions": [
      "teklifler",
      "firsatlar"
    ],
    "view.recommendations": [
      "ideas improving",
      "ipuclari",
      "ipucu ver",
      "fikir ver"
    ],
    "view.reports": [
      "istatistikleri",
      "business insights"
    ],
    "view.settings": [
      "secenekleri",
      "options",
      "configuration"
    ],
    "view.team": [
      "mesai cizelgesi",
      "employee",
      "calisanlari",
      "crew",
      "employees"
    ],
    "view.vendor_prices": [
      "where cheaper",
      "fiyat kiyasla",
      "en ucuz kim",
      "en ucuz tedarikci"
    ],
    "figures.price_changes": [
      "what has become dearer",
      "maliyet artislari"
    ],
    "figures.top_items": [
      "cok tutulanlar"
    ],
    "view.dashboard": [
      "control panel"
    ],
    "view.receiving": [
      "geldi"
    ],
    "view.vendors": [
      "wholesalers"
    ]
  },
  "aliases": {}
};
