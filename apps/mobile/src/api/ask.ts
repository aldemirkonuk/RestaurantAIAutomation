import { api } from "./client";

/**
 * Ask the house's books (`POST /ask/folios`, ADR 0145). Read-only: an ask is
 * saved and answered, and nothing here changes stock, orders or money. The
 * house and the role come from the token on the gateway.
 */

export interface AskCell {
  id: string;
  /** Names the figure, e.g. `below:count` or `orders:shown`. */
  key: string;
  label: string;
  value: string | number | boolean | null;
  unit: string | null;
  provenance: "stated" | "defaulted" | "derived" | "not_recorded";
}

export interface AskRow {
  key: string;
  cells: AskCell[];
}

export interface AskFinding {
  asOf: string;
  rows: AskRow[];
  choices?: { id: string; label: string }[];
}

export interface AskAnswer {
  kind: string;
  /** Model knowledge. */
  text?: string;
  /** The server's own sentence for a refusal. */
  line?: string;
  reason?: string;
  finding?: AskFinding;
  focus?: { cellId: string }[];
}

export interface AskArgs {
  subjectId?: string;
  subjectText?: string;
  from?: string;
  to?: string;
}

export interface AskFolio {
  id: string;
  utterance: string;
  status: "pending" | "complete" | "failed";
  reading_id: string | null;
  reading_version: number | null;
  reading_args: AskArgs | null;
  answer: AskAnswer | null;
}

export interface AskInput {
  /** Re-sending the same id returns the saved answer; it is never paid twice. */
  requestId: string;
  utterance: string;
  readingId?: string;
  readingVersion?: number;
  args?: AskArgs;
  previousFolioId?: string;
}

export function submitAsk(input: AskInput) {
  return api<AskFolio>("/ask/folios", {
    method: "POST",
    body: { ...input, origin: "page" },
    timeoutMs: 60_000,
  });
}

/** A v4 UUID. An id for replays, not a secret, so `Math.random` will do. */
export function newRequestId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** The same question with one of the offered records picked as its subject. */
export function askAboutChoice(folio: AskFolio, choiceId: string): AskInput | null {
  if (!folio.reading_id) return null;
  const { subjectText: _replaced, ...args } = folio.reading_args ?? {};
  return {
    requestId: newRequestId(),
    utterance: folio.utterance,
    readingId: folio.reading_id,
    readingVersion: folio.reading_version ?? 1,
    args: { ...args, subjectId: choiceId },
    previousFolioId: folio.id,
  };
}

export interface AskFigure {
  id: string;
  label: string;
  value: string;
  /** Said under any figure the house did not itself record. */
  mark: string | null;
  assumed: boolean;
}

export interface AskView {
  /** Where the answer comes from, or why there is none. */
  title: string;
  line: string | null;
  /** The reading's own counts, the unknown ones included. Always shown. */
  summary: AskFigure[];
  /** The records the answer points at, one group each. */
  records: AskFigure[][];
  /** Every record that came back, `records` included. */
  all: AskFigure[][];
  /** How many records match, which can be more than came back. */
  total: number;
  choices: { id: string; label: string }[];
  asOf: string | null;
  pending: boolean;
}

const TITLE: Record<string, string> = {
  reading: "From your books",
  model_knowledge: "Not from your books",
  could_not_answer: "No answer",
  not_permitted: "Not for your role",
  clarify: "Which one?",
  not_built: "Can't answer that yet",
  no_reading_matched: "Can't answer that yet",
  requirements_unsatisfied: "Your books are missing something",
  not_in_your_books: "Not in your books",
  could_not_read: "Couldn't read your books",
};

const REASON: Record<string, string> = {
  empty_register: "Nothing is recorded here yet.",
  missing_subject: "Name the item or the order.",
  ambiguous_subject: "More than one matches.",
  subject_not_found: "Nothing in this house has that name.",
  missing_window: "Say which dates you mean.",
  invalid_window: "Give the period as two dates.",
  missing_unit: "The item has no unit recorded, so no quantity is given.",
  missing_verified_link: "No checked receipt is linked to this item.",
  missing_currency_provenance:
    "The receipt's currency is not recorded, so no price is given.",
  missing_pack: "The pack size is not recorded, so no bottle count is given.",
  query_failed: "Part of your records did not answer. Try again.",
  source_changed: "The records changed while being read. Try again.",
  source_limit: "There is too much to read at once. Ask about fewer days.",
  unrecorded_figure: "A figure this needs is not recorded.",
  model_unavailable: "The assistant did not respond. Try again.",
  spend_ceiling: "Today's AI allowance for this house is used up.",
  role_share_used: "Your role's AI allowance for today is used up.",
  allowance_unreadable: "Today's AI allowance couldn't be checked. Try again.",
  invalid_model_reply: "The answer failed our checks, so it is not shown.",
  no_matching_question: "Try asking about stock, orders or deliveries.",
  unimplemented_question: "Try asking about stock, orders or deliveries.",
};

/** An unrecorded figure is a dash, never a zero; a measured zero is `0`. */
function figure(cell: AskCell): string {
  const { value, unit } = cell;
  if (value === null || value === undefined) return "—";
  if (typeof value === "number" && !Number.isFinite(value)) return "—";
  const body =
    typeof value === "boolean"
      ? value
        ? "yes"
        : "no"
      : typeof value === "number"
        ? value.toLocaleString()
        : value;
  return unit ? `${body} ${unit}` : body;
}

function markOf(cell: AskCell): string | null {
  if (figure(cell) === "—") return "Not recorded";
  switch (cell.provenance) {
    case "stated":
      return null;
    case "defaulted":
      return "Assumed. Your house never set this.";
    case "derived":
      return "Worked out from your records";
    case "not_recorded":
      return "Not recorded";
    default:
      return "Source not known";
  }
}

const figures = (row: AskRow): AskFigure[] =>
  row.cells.map((c) => ({
    id: c.id,
    label: c.label,
    value: figure(c),
    mark: markOf(c),
    assumed: c.provenance === "defaulted",
  }));

const isSummary = (row: AskRow) => /(^|[:-])coverage$/.test(row.key);

/** These count lots or movements but list places or lanes, and list them all. */
const GROUPED = new Set(["inventory.locations", "inventory.movements"]);

/** The gateway sends at most 100 records; its first count is the real total. */
function totalOf(folio: AskFolio, rows: AskRow[], listed: number): number {
  if (folio.reading_id && GROUPED.has(folio.reading_id)) return listed;
  const counted = rows.find(isSummary)?.cells[0]?.value;
  return typeof counted === "number" ? Math.max(counted, listed) : listed;
}

/** Null when nothing is left out. */
export function recordCount(shown: number, total: number): string | null {
  return shown < total
    ? `Showing ${shown.toLocaleString()} of ${total.toLocaleString()} records.`
    : null;
}

/** The gateway offers at most this many matches to pick from. */
const MAX_CHOICES = 30;

export function askView(folio: AskFolio): AskView {
  const { answer } = folio;
  const none = {
    line: null,
    summary: [],
    records: [],
    all: [],
    total: 0,
    choices: [],
    asOf: null,
  };
  if (folio.status === "failed" && !answer) {
    return { ...none, title: "No answer", line: "Ask it again.", pending: false };
  }
  if (folio.status === "pending" || !answer) {
    return {
      ...none,
      title: "Still working",
      line: "Your question is saved.",
      pending: true,
    };
  }
  const title = TITLE[answer.kind] ?? "No answer";
  if (answer.kind === "model_knowledge") {
    return { ...none, title, line: answer.text ?? null, pending: false };
  }
  const focus = new Set((answer.focus ?? []).map((f) => f.cellId));
  const rows = answer.kind === "reading" ? (answer.finding?.rows ?? []) : [];
  const items = rows.filter((row) => !isSummary(row));
  const choices = answer.kind === "clarify" ? (answer.finding?.choices ?? []) : [];
  return {
    title,
    line:
      answer.line ??
      (choices.length >= MAX_CHOICES
        ? `The first ${MAX_CHOICES} matches. If yours is missing, ask with its full name.`
        : undefined) ??
      (answer.reason ? REASON[answer.reason] : undefined) ??
      (rows.length === 0 ? "We couldn't answer that one." : null),
    // How many the gateway sent is not how many are on screen: `recordCount` says that.
    summary: rows
      .filter(isSummary)
      .flatMap((row) => figures({ ...row, cells: row.cells.filter((c) => !/:shown$/.test(c.key)) })),
    records: items
      .filter((row) => row.cells.some((c) => focus.has(c.id)))
      .map(figures),
    all: items.map(figures),
    total: totalOf(folio, rows, items.length),
    choices,
    asOf: answer.kind === "reading" ? (answer.finding?.asOf ?? null) : null,
    pending: false,
  };
}
