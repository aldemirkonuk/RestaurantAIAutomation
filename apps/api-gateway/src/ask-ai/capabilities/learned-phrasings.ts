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
    "figures.on_shift": [
      "who rostered"
    ],
    "figures.price_changes": [
      "what has become dearer",
      "maliyet artislari"
    ],
    "figures.sales": [
      "income"
    ],
    "figures.slow_items": [
      "drinks nobody buys",
      "unpopular"
    ],
    "figures.top_items": [
      "cok tutulanlar"
    ],
    "read.goals.targets": [
      "milestones"
    ],
    "read.inventory.low_stock": [
      "eksikleri"
    ],
    "read.orders.open": [
      "outstanding purchase orders"
    ],
    "view.dashboard": [
      "control panel"
    ],
    "view.inventory": [
      "warehouse"
    ],
    "view.logs": [
      "audit trail"
    ],
    "view.messages": [
      "letters",
      "post"
    ],
    "view.notifications": [
      "warnings"
    ],
    "view.orders": [
      "satin alma",
      "procurement"
    ],
    "view.promotions": [
      "offers",
      "firsatlar"
    ],
    "view.receiving": [
      "geldi"
    ],
    "view.recommendations": [
      "ideas"
    ],
    "view.reports": [
      "istatistikleri"
    ],
    "view.settings": [
      "secenekleri"
    ],
    "view.team": [
      "employee",
      "calisanlari",
      "crew"
    ],
    "view.vendor_prices": [
      "where cheaper"
    ],
    "view.vendor_scorecard": [
      "supplier rating"
    ],
    "view.vendors": [
      "wholesalers"
    ]
  },
  "aliases": {
    "bar": "cellar",
    "ver": "recommendations"
  }
};
