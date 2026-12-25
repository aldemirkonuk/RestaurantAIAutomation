/**
 * The landing page at `/` for a stranger (ADR 0320, ADR 0344, ADR 0431).
 *
 * One screen says what Mudavym is and shows it working; everything after it is
 * opened by the reader: three views of the system at work, the parts of the
 * house it runs, the approval it always waits for, and the questions.
 * Every figure and name on the page is a sample and is labelled as one beside
 * it. The page sets no cookie, loads no third-party script and sends nothing
 * anywhere; every link is a route of the app or an anchor on the page.
 *
 * Motion is transform and opacity only, with no scroll listener, and
 * `prefers-reduced-motion` shows every finished state at once. Colours come from
 * the `.mudavym` tokens. The copy carries no em or en dash (seo.test.ts).
 */
import { CSSProperties, Fragment, MouseEvent, ReactNode, Ref, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { writeLandingHouseName, LANDING_NAME_MAX } from '../../lib/landingHouseName';
import {
  ArrowRight,
  BookOpen,
  Check,
  ClipboardList,
  Coins,
  EyeOff,
  FileText,
  KeyRound,
  LayoutGrid,
  Lock,
  Mail,
  MessageSquare,
  PhoneCall,
  Plus,
  Receipt,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  Users,
  WifiOff,
  Wine,
} from 'lucide-react';
import { Seal } from '../../components/mudavym/Seal';
import { SlidingPill } from '../../components/mudavym/SlidingPill';
import { Wordmark } from '../../components/mudavym/Wordmark';
import './landing.css';
import { CTA, JOIN, START } from './doors';

// The button's words and the two doors into the form live in ./doors, so /story
// can share them without loading this page.
export { CTA, JOIN, START } from './doors';

function reducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
  } catch {
    return false;
  }
}

function hasObserver(): boolean {
  return typeof IntersectionObserver === 'function';
}

function money(n: number): string {
  return '$' + n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function Go({
  to,
  className = 'ld-btn',
  innerRef,
  tabIndex,
  onGo,
}: {
  to: string;
  onGo?: () => void;
  className?: string;
  innerRef?: Ref<HTMLAnchorElement>;
  tabIndex?: number;
}) {
  return (
    <Link className={className} to={to} ref={innerRef} tabIndex={tabIndex} onClick={onGo}>
      {CTA} <ArrowRight aria-hidden="true" strokeWidth={2} />
    </Link>
  );
}

/* ------------------------------------------------------------------ */
/* The evening feed: what the system does while the house is serving.  */
/* ------------------------------------------------------------------ */

type Agent = 'Receiving' | 'Cellar' | 'Orders' | 'Mail' | 'Sales' | 'Insights' | 'Counts';

const AGENT_ICON: Record<Agent, ReactNode> = {
  Receiving: <Receipt aria-hidden="true" />,
  Cellar: <Wine aria-hidden="true" />,
  Orders: <ShoppingCart aria-hidden="true" />,
  Mail: <Mail aria-hidden="true" />,
  Sales: <TrendingUp aria-hidden="true" />,
  Insights: <Sparkles aria-hidden="true" />,
  Counts: <ClipboardList aria-hidden="true" />,
};

interface FeedEvent {
  agent: Agent;
  text: string;
  /** What waits for a person, and what it reads once they said yes. */
  ask?: [string, string];
}

/** A sample evening. Every vendor, person and number is invented; the card says so. */
export const EVENTS: readonly FeedEvent[] = [
  { agent: 'Receiving', text: 'Invoice from Northfield Wine Co. read. 14 lines, one price above what you agreed.', ask: ['Hold line 3', 'Held'] },
  { agent: 'Cellar', text: 'Albariño 2023 is down to 4 bottles. Your par is 12.', ask: ['Draft order', 'Drafted'] },
  { agent: 'Mail', text: 'Harbor Line Spirits moved Thursday to Friday. Your calendar has it.' },
  { agent: 'Sales', text: 'Lunch sales are in. 86 covers, 41 drinks poured, stock moved to match.' },
  { agent: 'Orders', text: 'Order to Mission Street Produce drafted from last week’s sales.', ask: ['Approve', 'Sent by you'] },
  { agent: 'Insights', text: 'Gin 1 L cost rose 8% over three deliveries. The agreed price did not.', ask: ['Ask for credit', 'Draft ready'] },
  { agent: 'Counts', text: 'Bar count closed by Ana. 212 bottles, 3 short against sales.' },
  { agent: 'Mail', text: 'Reply to Northfield drafted, asking for $32.40 back on line 3.', ask: ['Approve', 'Sent by you'] },
];

interface FeedItem {
  id: number;
  ev: FeedEvent;
  done: boolean;
  time: string;
}

const FEED_ROWS = 5;
/** One new event every so often: slow enough to read each one. */
const FEED_STEP = 2600;
/** How long an ask waits before the sample person says yes. */
const FEED_YES = 1500;

function clock(i: number): string {
  // A sample evening from 5:02 pm, seven minutes a beat, wrapping before 11 pm.
  const m = 17 * 60 + ((2 + i * 7) % (6 * 60));
  const h = Math.floor(m / 60) % 12 || 12;
  return `${h}:${String(m % 60).padStart(2, '0')} pm`;
}

/** The evening so far, newest first. Still, the asks stay open: that is what waits for a person. */
function seed(reduced: boolean): FeedItem[] {
  const n = reduced ? FEED_ROWS : 4;
  return EVENTS.slice(0, n)
    .map((ev, i) => ({ id: i, ev, done: reduced ? !ev.ask : true, time: clock(i) }))
    .reverse();
}

function Feed({ reduced }: { reduced: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<FeedItem[]>(() => seed(reduced));
  const next = useRef(items.length);
  const [live, setLive] = useState(!hasObserver());

  // The feed runs only while it is on screen: a reader who scrolled past is not
  // paying for an evening they cannot see.
  useEffect(() => {
    const el = ref.current;
    if (reduced || !el || !hasObserver()) return;
    const io = new IntersectionObserver((es) => setLive(es.some((e) => e.isIntersecting)), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [reduced]);

  // Job: show the system working while the house serves. A new event arrives at
  // the top, the rest step down, and an ask turns to its answer once the sample
  // person says yes, so "waiting for you" counts down in front of the reader.
  useEffect(() => {
    // Each sample event arrives once; then the evening is over and the card rests.
    if (reduced || !live || next.current >= EVENTS.length) return;
    let yes: number | undefined;
    const tick = window.setInterval(() => {
      const id = next.current++;
      const ev = EVENTS[id];
      if (next.current >= EVENTS.length) window.clearInterval(tick);
      setItems((prev) => [{ id, ev, done: !ev.ask, time: clock(id) }, ...prev].slice(0, FEED_ROWS + 1));
      if (ev.ask) {
        yes = window.setTimeout(
          () => setItems((cur) => cur.map((it) => (it.id === id ? { ...it, done: true } : it))),
          FEED_YES,
        );
      }
    }, FEED_STEP);
    return () => {
      window.clearInterval(tick);
      if (yes === undefined) return;
      // Off screen the person has said yes: an ask cut short here would wait for good.
      window.clearTimeout(yes);
      setItems((cur) => cur.map((it) => (it.done ? it : { ...it, done: true })));
    };
  }, [reduced, live]);

  const waiting = items.slice(0, FEED_ROWS).filter((it) => !it.done).length;

  return (
    <div className="ld-feed" ref={ref}>
      <div className="ld-feed-head">
        <div>
          <b>Tonight, a sample house</b>
          <span>Invented names and numbers.</span>
        </div>
      </div>
      <ol className="ld-feed-list" aria-label="A sample evening, newest first" aria-live="off">
        {items.map((it, i) => (
          <li
            key={it.id}
            className={'ld-ev' + (i >= FEED_ROWS ? ' is-out' : '')}
            style={{ '--row': i } as CSSProperties}
            aria-hidden={i >= FEED_ROWS ? true : undefined}
          >
            <span className="ld-ev-icon">{AGENT_ICON[it.ev.agent]}</span>
            <div className="ld-ev-body">
              <div className="ld-ev-meta">
                <span>{it.ev.agent}</span>
                <span className="ld-mono">{it.time}</span>
              </div>
              <p>{it.ev.text}</p>
            </div>
            {it.ev.ask ? (
              <span className={'ld-ev-ask' + (it.done ? ' is-done' : '')}>
                {it.done ? (
                  <>
                    <Check aria-hidden="true" strokeWidth={2.5} /> {it.ev.ask[1]}
                  </>
                ) : (
                  it.ev.ask[0]
                )}
              </span>
            ) : (
              <span className="ld-ev-ok" aria-label="Done">
                <Check aria-hidden="true" strokeWidth={2.5} />
              </span>
            )}
          </li>
        ))}
      </ol>
      <div className="ld-feed-foot">
        <span>Waiting for you</span>
        <b className="ld-mono" key={waiting}>
          {waiting}
        </b>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* What it runs: each part, opened by the reader, with its picture.     */
/* ------------------------------------------------------------------ */

function MiniInvoice() {
  const rows: [string, string, boolean?][] = [
    ['Prosecco NV', '12 × 11.40'],
    ['Albariño 2023', '12 × 14.20'],
    ['Sancerre 2023', '12 × 22.50', true],
    ['Rioja Crianza 2020', '12 × 12.10'],
  ];
  return (
    <div className="ld-mini-doc" aria-hidden="true">
      <span className="ld-mini-scan" />
      {rows.map(([a, b, bad], i) => (
        <div key={a} className={'ld-mini-row' + (bad ? ' is-bad' : '')} style={{ '--i': i } as CSSProperties}>
          <span>{a}</span>
          <span className="ld-mono">{b}</span>
          {bad ? <em>Agreed 19.80</em> : <Check strokeWidth={2.5} />}
        </div>
      ))}
    </div>
  );
}

function MiniShelf() {
  const bars = [0.82, 0.64, 0.22, 0.9, 0.55];
  return (
    <div className="ld-mini-shelf" aria-hidden="true">
      {bars.map((h, i) => (
        <span key={i} className={h < 0.3 ? 'is-low' : undefined} style={{ '--h': h, '--i': i } as CSSProperties} />
      ))}
    </div>
  );
}

function MiniOrder() {
  return (
    <div className="ld-mini-order" aria-hidden="true">
      <div className="ld-mini-par">
        <span>Par 12</span>
        <i />
      </div>
      <div className="ld-mini-po">
        <ShoppingCart strokeWidth={2} /> Draft order: 8 bottles
      </div>
    </div>
  );
}

function MiniMail() {
  return (
    <div className="ld-mini-mail" aria-hidden="true">
      <p className="ld-bub ld-bub-in">Can we move Thursday&rsquo;s delivery to Friday?</p>
      <p className="ld-bub ld-bub-out">
        <span>Draft</span>Friday works. Please bring the six missing bottles of vodka with it.
      </p>
    </div>
  );
}

function MiniPos() {
  const rows: [string, string][] = [
    ['A sales export', 'Today'],
    ['Toast', 'In progress'],
    ['Square, Clover', 'Next'],
  ];
  return (
    <ul className="ld-mini-pos">
      {rows.map(([a, b], i) => (
        <li key={a} style={{ '--i': i } as CSSProperties}>
          <span>{a}</span>
          <b>{b}</b>
        </li>
      ))}
    </ul>
  );
}

function MiniAsk() {
  return (
    <div className="ld-mini-ask" aria-hidden="true">
      <p className="ld-ask-q">
        <MessageSquare strokeWidth={2} />
        <span>What did we spend on wine in September?</span>
      </p>
      <p className="ld-ask-a">
        <span className="ld-mono">$18,240</span> across 9 deliveries, 6% more than August. Most of the rise is two
        vendors.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* What it notices.                                                     */
/* ------------------------------------------------------------------ */

interface Notice {
  kind: string;
  text: string;
  worth?: string;
  /** A tiny picture: a line (points 0..1, higher is more) or bars. */
  line?: number[];
  bars?: number[];
}

const NOTICES: readonly Notice[] = [
  {
    kind: 'Price drift',
    text: 'Gin 1 L went from $24.00 to $25.90 over three deliveries. You agreed $24.00.',
    worth: money(12 * 1.9) + ' on the last delivery',
    line: [0.2, 0.32, 0.5, 0.82],
  },
  {
    kind: 'Billed, not delivered',
    text: 'Mission Street Produce billed 24 cases of limes on an order for 12.',
    worth: money(12 * 15.5) + ' to claim',
    bars: [0.45, 0.9],
  },
  {
    kind: 'Sitting still',
    text: 'Seven bottles of Barolo 2019 have not sold in 63 days. Feature it or stop reordering it.',
    worth: money(7 * 66) + ' on the shelf',
    line: [0.6, 0.58, 0.6, 0.59],
  },
  {
    kind: 'Running short',
    text: 'Your last four Saturdays each beat the one before. Your lime par is two cases short.',
    bars: [0.4, 0.55, 0.7, 0.88],
  },
  {
    kind: 'Cost creep',
    text: 'Wine cost was 31.4% of wine sales last week, up from 28.9%.',
    line: [0.3, 0.34, 0.33, 0.62],
  },
  {
    kind: 'A better source',
    text: 'Two vendors carry your Albariño. Larkspur is $1.10 a bottle less, and delivers Thursdays.',
    worth: money(36 * 1.1) + ' a month at your pace',
    bars: [0.8, 0.68],
  },
];

function NoticePicture({ n }: { n: Notice }) {
  if (n.line) {
    const pts = n.line.map((v, i) => `${8 + (i * 104) / (n.line!.length - 1)},${44 - v * 36}`);
    return (
      <svg viewBox="0 0 120 50" className="ld-np" aria-hidden="true">
        <polyline pathLength={1} points={pts.join(' ')} />
      </svg>
    );
  }
  return (
    <span className="ld-np ld-np-bars" aria-hidden="true">
      {(n.bars ?? []).map((v, i) => (
        <i key={i} style={{ '--h': v, '--i': i } as CSSProperties} />
      ))}
    </span>
  );
}

function Notices() {
  return (
    <>
      <ul className="ld-notices">
        {NOTICES.map((n) => (
          <li key={n.kind}>
            <div>
              <b>{n.kind}</b>
              <p>{n.text}</p>
              {n.worth ? <span className="ld-mono">{n.worth}</span> : null}
            </div>
            <NoticePicture n={n} />
          </li>
        ))}
      </ul>
      <p className="ld-note">Six sample notices. Every vendor, price and count is invented.</p>
    </>
  );
}

interface Part {
  key: string;
  icon: ReactNode;
  name: string;
  claim: string;
  body: string;
  /** What a house uses for this today. */
  was?: string;
  picture?: ReactNode;
}

const PARTS: readonly Part[] = [
  {
    key: 'inv',
    icon: <Wine />,
    name: 'Stock',
    claim: 'A count you can trust.',
    body: 'Deliveries and sales move the count by the bottle, and an open bottle by the glass poured.',
    was: 'The cellar spreadsheet and the clipboard count',
    picture: <MiniShelf />,
  },
  {
    key: 'mail',
    icon: <Mail />,
    name: 'Vendors',
    claim: 'One inbox for all of them.',
    body: 'Vendor email lands in one place, and a reply is drafted in your voice.',
    was: 'Vendor texts and four inboxes',
    picture: <MiniMail />,
  },
  {
    key: 'rec',
    icon: <Receipt />,
    name: 'Invoices',
    claim: 'Read from a photo, line by line.',
    body: 'Each line is matched to what you ordered and checked against the price you agreed.',
    was: 'Paper invoices',
    picture: <MiniInvoice />,
  },
  {
    key: 'ord',
    icon: <ShoppingCart />,
    name: 'Orders',
    claim: 'Drafted before you run out.',
    body: 'Pars and what sold last week draft the next order. You change it or send it.',
    picture: <MiniOrder />,
  },
  {
    key: 'tables',
    icon: <LayoutGrid />,
    name: 'Tables',
    claim: 'Learned from your till.',
    body: 'The tables come from the checks your till sends, so nobody draws them by hand.',
  },
  {
    key: 'team',
    icon: <Users />,
    name: 'Team',
    claim: 'Who is on, and what they can see.',
    body: 'Schedule the week in one place. Owners, managers and staff each see only what their role allows.',
  },
  {
    key: 'menu',
    icon: <BookOpen />,
    name: 'Menu',
    claim: 'One photo sets it up.',
    body: 'Photograph the menu, and Mudavym sets it out as your house’s list.',
  },
  {
    key: 'pos',
    icon: <TrendingUp />,
    name: 'POS',
    claim: 'What sells moves the shelf.',
    body: 'What sold moves what is on the shelf.',
    was: 'A sales export',
    picture: <MiniPos />,
  },
  {
    key: 'ins',
    icon: <Sparkles />,
    name: 'Analytics',
    claim: 'It notices before you do.',
    body: 'A price that creeps, a bottle that stopped selling, a count that does not match the sales.',
    was: 'A calculator',
    picture: <Notices />,
  },
  {
    key: 'ask',
    icon: <MessageSquare />,
    name: 'Ask',
    claim: 'Any question about the house.',
    body: 'Answers come from your own records, with the numbers behind them.',
    picture: <MiniAsk />,
  },
];

/* ------------------------------------------------------------------ */
/* One delivery, from the door to the books.                           */
/* ------------------------------------------------------------------ */

interface Beat {
  title: string;
  body: string;
}

const BEATS: readonly Beat[] = [
  { title: 'It arrives.', body: 'Someone photographs the paper invoice. That is the whole job at the door.' },
  { title: 'It is read.', body: 'Item, size, count and price, matched to the order you placed.' },
  { title: 'It is checked.', body: 'Against the price you agreed and what came in. Anything off is held.' },
  { title: 'It is counted.', body: 'What arrived goes into stock by the bottle, ready for tonight’s count.' },
  { title: 'It is answered.', body: 'A credit request is drafted with the lines and numbers. You approve it.' },
  { title: 'It is remembered.', body: 'The agreed price and the six still owed. The next order starts from them.' },
];

interface StageLine {
  item: string;
  qty: number;
  unit: number;
  flag?: string;
}

/** The sample delivery. Every price is invented; the stage says so. */
const STAGE_LINES: readonly StageLine[] = [
  { item: 'Prosecco NV, 750 ml', qty: 12, unit: 11.4 },
  { item: 'Albariño 2023, 750 ml', qty: 12, unit: 14.2 },
  { item: 'Sancerre 2023, 750 ml', qty: 12, unit: 22.5, flag: 'Agreed $19.80. $32.40 over.' },
  { item: 'Rioja Crianza 2020, 750 ml', qty: 12, unit: 12.1 },
  { item: 'Vodka, 1 L', qty: 12, unit: 19.5, flag: 'Six came, twelve billed. $117.00 over.' },
];
/** $32.40 (Sancerre's price) + $117.00 (vodka's count). */
const OVER = 149.4;

function Stage({ step }: { step: number }) {
  const cls = ['ld-stage'];
  for (let i = 0; i <= step; i++) cls.push('s' + i);
  const result: ReactNode[] = [
    <>Photo taken at the door, 4:10 pm.</>,
    <>5 lines read. Matched to order 1043.</>,
    <>
      2 lines disagree. <b className="ld-mono">{money(OVER)}</b> held.
    </>,
    <>54 bottles into the cellar. Vodka: 6, not 12.</>,
    <>Credit request drafted. Waiting for your yes.</>,
    <>Kept: Sancerre at $19.80. Six vodka still owed.</>,
  ];
  return (
    <div className={cls.join(' ')} aria-hidden="true">
      <div className="ld-stage-doc">
        <span className="ld-stage-flash" />
        <div className="ld-stage-head">
          <div>
            <b>Larkspur Cellars</b>
            <span>Invoice 20931, Tuesday</span>
          </div>
          <span className="ld-stage-sample">Sample</span>
        </div>
        <ul>
          {STAGE_LINES.map((l, i) => (
            <li key={l.item} className={l.flag ? 'is-flag' : undefined} style={{ '--i': i } as CSSProperties}>
              <span className="ld-stage-item">{l.item}</span>
              <span className="ld-mono">
                {l.qty} &times; {l.unit.toFixed(2)}
              </span>
              {l.flag ? <em>{l.flag}</em> : null}
            </li>
          ))}
        </ul>
        <div className="ld-stage-cellar">
          <Wine strokeWidth={2} />
          <span>Cellar</span>
          <b className="ld-mono">+54</b>
        </div>
      </div>
      <div className="ld-stage-draft">
        <div className="ld-stage-draft-head">
          <Mail strokeWidth={2} /> To Larkspur Cellars
        </div>
        <p>
          Line 3 was billed at $22.50; we agreed $19.80. On line 5, six bottles came and twelve were billed. Please
          credit {money(OVER)}.
        </p>
        <span className="ld-stage-yes">
          <Check strokeWidth={2.5} /> Sent by you
        </span>
      </div>
      <div className="ld-stage-result">
        {result.map((r, i) => (
          <p key={i} className={i === step ? 'is-now' : undefined}>
            {r}
          </p>
        ))}
      </div>
    </div>
  );
}

/** How long each step of the delivery is held while it plays itself. */
const BEAT_STEP = 2200;

/** Job of the motion: the paper changes as the step is named, so the words and
 *  the picture are always about the same moment. It plays once when first seen
 *  and stops for good the moment the reader picks a step. */
function Delivery({ reduced }: { reduced: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const last = BEATS.length - 1;
  const [step, setStep] = useState(reduced ? last : 0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (reduced || !el || !hasObserver()) return;
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return;
        io.disconnect();
        setPlaying(true);
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reduced]);

  useEffect(() => {
    if (!playing) return;
    if (step >= last) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => setStep((n) => Math.min(n + 1, last)), BEAT_STEP);
    return () => window.clearTimeout(t);
  }, [playing, step, last]);

  return (
    <div className="ld-story" ref={ref}>
      <ol className="ld-beats">
        {BEATS.map((b, i) => (
          <li key={b.title} className={i === step ? 'is-now' : undefined}>
            <button
              type="button"
              aria-current={i === step ? 'step' : undefined}
              onClick={() => {
                setPlaying(false);
                setStep(i);
              }}
            >
              <span className="ld-beat-n">{i + 1}</span>
              <span className="ld-beat-t">{b.title}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="ld-story-stage">
        <p className="ld-beat-say">{BEATS[step].body}</p>
        <Stage step={step} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Goals.                                                               */
/* ------------------------------------------------------------------ */

const GOALS: readonly [string, string][] = [
  ['Typing invoices by hand', 'Reading them from a photo'],
  ['Counting the cellar all night', 'Counting as you go'],
  ['Finding the overcharge next month', 'Catching it at the door'],
  ['Guessing the order', 'Ordering from what sold'],
  ['Chasing vendors across four inboxes', 'One inbox, replies drafted'],
];

const ROAD: readonly [string, string, string][] = [
  ['Now', 'The whole bar.', 'Wine, beer, spirits and everything behind the bar: invoices, counts, orders and vendor mail.'],
  ['Next', 'Your POS, connected.', 'Toast first, then Square and Clover, so what sells moves your stock without an export.'],
  ['Then', 'The bakery.', 'Flour to finished loaf: ingredients, recipes, batches and waste. The first step into food.'],
  ['After that', 'The whole kitchen.', 'Every station and every ingredient, from the delivery door to the plate.'],
];

/* ------------------------------------------------------------------ */
/* The same evening, twice: the way it goes now and the way it goes on  */
/* Mudavym, hour against hour.                                          */
/* ------------------------------------------------------------------ */

interface Moment {
  time: string;
  what: string;
  /** [what happens, its tag] the way it goes now. */
  was: [string, string];
  /** [what happens, its tag] on Mudavym. */
  now: [string, string];
}

/** A sample evening. The times and the price are invented; the section says so. */
export const EVENING: readonly Moment[] = [
  {
    time: '4:05 pm',
    what: 'The delivery',
    was: ['The driver waits while someone ticks cases off a paper invoice.', 'On paper'],
    now: ['One photo at the door. Every line is read and matched to the order.', 'Read'],
  },
  {
    time: '4:20 pm',
    what: 'A price',
    was: ['The Sancerre is billed $2.70 a bottle over the price you agreed. Nobody sees it.', 'Missed'],
    now: ['The $2.70 is caught on line 3, and a credit request waits for your yes.', 'Caught'],
  },
  {
    time: '6:15 pm',
    what: 'Vendor mail',
    was: ['A vendor writes about Thursday. The email sits in one of four inboxes.', 'Buried'],
    now: ['It is read, filed under the vendor, and a reply is drafted for you.', 'Drafted'],
  },
  {
    time: '11:40 pm',
    what: 'The close',
    was: ['The night’s invoices get typed into a spreadsheet after service.', 'After close'],
    now: ['The invoices are already in the books. You lock up.', 'Done'],
  },
  {
    time: 'Monday',
    what: 'The order',
    was: ['The order is written from memory and a walk through the cellar.', 'A guess'],
    now: ['The order is drafted from what sold and what is on the shelf, for your yes.', 'From sales'],
  },
];

/** Job of the motion: every hour flips from the old way to the new one, a beat
 *  apart, so the reader compares each hour with itself. It flips once on its own
 *  when first seen, so a reader who never touches the switch still sees both. */
function Evening({ reduced }: { reduced: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const [on, setOn] = useState(() => reduced || !hasObserver());

  useEffect(() => {
    const el = ref.current;
    if (reduced || !el || !hasObserver()) return;
    let timer: number | undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        timer = window.setTimeout(() => {
          if (!touched.current) setOn(true);
        }, 1600);
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => {
      io.disconnect();
      window.clearTimeout(timer);
    };
  }, [reduced]);

  const pick = (v: boolean) => {
    touched.current = true;
    setOn(v);
  };

  // The switch is an attribute, not a class, for the reason the approval card gives.
  return (
    <div className="ld-eve" ref={ref} data-on={on || undefined}>
      <div className="ld-eve-switch" role="group" aria-label="Which evening to show">
        <span className="ld-eve-thumb" aria-hidden="true" />
        <button type="button" aria-pressed={!on} onClick={() => pick(false)}>
          Without Mudavym
        </button>
        <button type="button" aria-pressed={on} onClick={() => pick(true)}>
          With Mudavym
        </button>
      </div>
      <ol className="ld-eve-list">
        {EVENING.map((m, i) => (
          <li key={m.time} style={{ '--i': i } as CSSProperties}>
            <span className="ld-eve-time ld-mono">{m.time}</span>
            <div className="ld-eve-body">
              <b>{m.what}</b>
              <div className="ld-eve-swap">
                <p className="ld-eve-was" aria-hidden={on}>
                  {m.was[0]}
                </p>
                <p className="ld-eve-now" aria-hidden={!on}>
                  {m.now[0]}
                </p>
              </div>
            </div>
            <span className="ld-eve-tag" aria-hidden="true">
              <i className="ld-eve-was">{m.was[1]}</i>
              <i className="ld-eve-now">{m.now[1]}</i>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Your numbers: the reader's own week, added up on this page. It shows */
/* where the hours go now and claims no saving.                         */
/* ------------------------------------------------------------------ */

type DialKey = 'inv' | 'invMin' | 'mail' | 'mailMin' | 'count' | 'rate';

interface Dial {
  key: DialKey;
  label: string;
  min: number;
  max: number;
  step: number;
  /** A placeholder to move, not an average; the note under the sum says so. */
  start: number;
  show: (v: number) => string;
}

const DIALS: readonly Dial[] = [
  { key: 'inv', label: 'Invoices a week', min: 0, max: 60, step: 1, start: 14, show: (v) => `${v}` },
  { key: 'invMin', label: 'Minutes to type and check one', min: 1, max: 30, step: 1, start: 9, show: (v) => `${v} min` },
  { key: 'mail', label: 'Vendor emails and calls a week', min: 0, max: 120, step: 1, start: 30, show: (v) => `${v}` },
  { key: 'mailMin', label: 'Minutes on each', min: 1, max: 20, step: 1, start: 4, show: (v) => `${v} min` },
  { key: 'count', label: 'Hours counting stock a week', min: 0, max: 20, step: 0.5, start: 4, show: (v) => `${v} h` },
  { key: 'rate', label: 'What an hour of that time costs', min: 10, max: 80, step: 1, start: 25, show: (v) => `$${v}` },
];

/** A month here is 52 weeks over 12. The note under the sum says so. */
const WEEKS = 52 / 12;

function hours(n: number): string {
  return n < 10 ? n.toFixed(1) : String(Math.round(n));
}

/** The arithmetic, apart from the page so a test can hold it to the note's words. */
export function week(v: Record<DialKey, number>) {
  const parts: [string, number][] = [
    ['Invoices', ((v.inv * v.invMin) / 60) * WEEKS],
    ['Vendor mail', ((v.mail * v.mailMin) / 60) * WEEKS],
    ['Counting', v.count * WEEKS],
  ];
  const total = parts.reduce((s, [, h]) => s + h, 0);
  return { parts, total, cost: total * v.rate };
}

/** Job of the motion: the bars fill by chore when first seen and re-weigh as a
 *  slider moves, so the reader sees which chore the hours sit in. */
function Numbers() {
  const [v, setV] = useState(
    () => Object.fromEntries(DIALS.map((d) => [d.key, d.start])) as Record<DialKey, number>,
  );
  const { parts, total, cost } = week(v);
  const top = Math.max(...parts.map(([, h]) => h), 0.001);
  return (
    <div className="ld-calc">
      <div className="ld-calc-in" role="group" aria-label="Your week">
        {DIALS.map((d) => (
          <label key={d.key} className="ld-dial">
            <span className="ld-dial-top">
              <span>{d.label}</span>
              {/* The slider says its own value; this is the same value, for the eye. */}
              <b className="ld-mono" aria-hidden="true">
                {d.show(v[d.key])}
              </b>
            </span>
            <input
              type="range"
              min={d.min}
              max={d.max}
              step={d.step}
              value={v[d.key]}
              aria-label={d.label}
              aria-valuetext={d.show(v[d.key])}
              style={{ '--p': `${((v[d.key] - d.min) / (d.max - d.min)) * 100}%` } as CSSProperties}
              onChange={(e) => {
                const n = Number(e.target.value);
                setV((p) => ({ ...p, [d.key]: n }));
              }}
            />
          </label>
        ))}
      </div>
      <div className="ld-calc-out">
        <span className="ld-calc-label">Your back office, every month</span>
        <p className="ld-calc-sum" aria-live="polite">
          <b className="ld-mono">{hours(total)}</b> hours
        </p>
        <p className="ld-calc-sub">
          That is <b>{(total / 8).toFixed(1)} working days</b> at eight hours a day, and{' '}
          <b>${Math.round(cost).toLocaleString('en-US')}</b> of paid time.
        </p>
        <ul className="ld-calc-bars">
          {parts.map(([name, h]) => (
            <li key={name}>
              <span>{name}</span>
              <span className="ld-calc-track">
                <i style={{ '--v': h / top } as CSSProperties} />
              </span>
              <b className="ld-mono">{hours(h)} h</b>
            </li>
          ))}
        </ul>
        <p className="ld-calc-why">
          This is the work Mudavym takes on. How much comes back to your house, we measure with you.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Further out: it calls your vendors. Not built (the founder's word,  */
/* 2026-10-28), so it prints no figure and no date.  */
/* ------------------------------------------------------------------ */

/** A sample call. The bar, the vendor and the words are invented; the note says so. */
const CALL: readonly ['us' | 'them', string][] = [
  ['us', 'Hi, this is the assistant for Juniper, calling about the Sancerre.'],
  ['them', 'Sure. What can I do for you?'],
  ['us', 'We take it every week. Is there a better price if we order it by the case?'],
  ['them', 'I can do a case price. I will send it over today.'],
];

/** Job of the motion: the call is read a line at a time, as it would happen, and
 *  it ends on an offer waiting for a person, not on a deal. The line's wave
 *  moves only while the call is being read, then stops. */
function Call() {
  return (
    <figure className="ld-call-card" aria-label="A sample call to a vendor">
      <div className="ld-call-head">
        <span className="ld-call-icon" aria-hidden="true">
          <PhoneCall strokeWidth={2} />
        </span>
        <div>
          <b>Calling Larkspur Cellars</b>
          <span>For a better price on the Sancerre</span>
        </div>
        <span className="ld-call-wave" aria-hidden="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <i key={i} style={{ '--i': i } as CSSProperties} />
          ))}
        </span>
      </div>
      <ol className="ld-call-lines">
        {CALL.map(([who, line], i) => (
          <li key={line} className={`is-${who}`} style={{ '--i': i } as CSSProperties}>
            <span>{who === 'us' ? 'Mudavym' : 'Larkspur'}</span>
            <p>{line}</p>
          </li>
        ))}
      </ol>
      <p className="ld-call-end" style={{ '--i': CALL.length } as CSSProperties}>
        <Check strokeWidth={2.5} aria-hidden="true" /> Offer brought back. <b>Waiting for your yes.</b>
      </p>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Your data, and the questions a stranger asks. Every sentence here    */
/* was checked against the code on main; ADR 0344 cites each file and   */
/* line. Where the code only half held a claim, the claim was narrowed. */
/* ------------------------------------------------------------------ */

const KEPT: readonly [ReactNode, string, string][] = [
  [<Lock key="l" />, 'Your house, kept apart.', 'Every request is checked against the restaurant you signed in to.'],
  [<KeyRound key="k" />, 'Sign in your way.', 'Email and password, Google, a passkey, or a code sent to your email.'],
  [<FileText key="f" />, 'The paper stays with it.', 'The photo or PDF of every invoice is kept with its record and shown beside the lines read from it.'],
  [<Coins key="c" />, 'Money in its own currency.', 'Each invoice keeps the currency it was billed in. Nothing is converted at a guessed rate.'],
  [<WifiOff key="w" />, 'A count survives bad signal.', 'Count the shelf on your phone, even offline, and it syncs when the signal returns.'],
  [<EyeOff key="e" />, 'No ads, no trackers.', 'No advertising or tracking scripts, and every font is served from Mudavym itself.'],
];

const FAQ: readonly [string, string][] = [
  ['What does it cost?', 'Nothing, for the first houses. We have not decided what comes after.'],
  [
    'What does it cover today?',
    'The bar: wine, beer, spirits and everything behind it. Invoices, counts, orders and vendor mail. The kitchen comes after, starting with the bakery.',
  ],
  [
    'Does it work with my POS?',
    'A till can send its checks today through a signed feed, which takes some setup on the till’s side. A Toast connection is partly built, and Square and Clover come after it.',
  ],
  [
    'Will it send anything without me?',
    'No. Orders and replies to vendors wait for a person to approve them. Automatic replies stay off until an owner or manager turns them on, and then each one waits two minutes so you can stop it.',
  ],
  [
    'Who can see our numbers?',
    'Your house. Every request is checked against the restaurant on your sign-in, and owners, managers and staff each see only what their role allows.',
  ],
  [
    'Does it work on a phone?',
    'Yes, in the phone’s browser, and it installs to your home screen. The delivery screen opens the rear camera, and a shelf count keeps working offline. There is no app in the app stores.',
  ],
  ['Which languages does it speak?', 'The app is in English. It reads vendor invoices in English and Turkish.'],
  [
    'How do I start?',
    'Make an account and photograph your menu, and Mudavym sets it as your house’s list. Then photograph each delivery invoice at the door.',
  ],
];

/* ------------------------------------------------------------------ */
/* The page.                                                            */
/* ------------------------------------------------------------------ */

/** The three ways to watch it work. The value is also the anchor that opens it. */
type View = 'how' | 'evening' | 'numbers';
const VIEWS: readonly { value: View; label: string }[] = [
  { value: 'how', label: 'A delivery' },
  { value: 'evening', label: 'An evening' },
  { value: 'numbers', label: 'Your week' },
];

function Question({ q, id, children }: { q: string; id?: string; children: ReactNode }) {
  return (
    <details className="ld-faq-item" id={id}>
      <summary>
        {q}
        <Plus strokeWidth={2} aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

export function Landing() {
  const [reduced] = useState(reducedMotion);
  const rootRef = useRef<HTMLDivElement>(null);
  const heroCtaRef = useRef<HTMLAnchorElement>(null);
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [houseName, setHouseName] = useState('');
  // Every Start free carries the typed name, not only the hero's (r112 onboarding-4).
  const carryName = () => writeLandingHouseName(houseName);
  const closeRef = useRef<HTMLElement>(null);
  const [dock, setDock] = useState(false);
  const [view, setView] = useState<View>('how');
  const [sent, setSent] = useState(false);

  // Links written before the page was folded still land: the view or the
  // question an old anchor names is opened, then scrolled to.
  useEffect(() => {
    const id = hash.slice(1);
    if (!id) return;
    if (id === 'evening' || id === 'numbers') setView(id);
    const el = document.getElementById(id === 'evening' || id === 'numbers' ? 'how' : id === 'next' ? 'goals' : id);
    if (!el) return;
    const fold = el.closest('details');
    if (fold) fold.open = true;
    el.scrollIntoView?.({ block: 'start' });
  }, [hash]);

  // Job: a block enters once, when it is first seen, so the reader's eye lands on
  // what just arrived. Reduced motion, or no observer, shows everything at once.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const targets = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));
    if (reduced || !hasObserver()) {
      targets.forEach((t) => t.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('is-in');
            io.unobserve(e.target);
          }
        }
      },
      { threshold: 0.1 },
    );
    targets.forEach((t) => io.observe(t));
    return () => io.disconnect();
  }, [reduced]);

  // On a phone, the one button follows once the hero's is out of view, and
  // steps aside when the closing one is on screen.
  useEffect(() => {
    const hero = heroCtaRef.current;
    const close = closeRef.current;
    if (!hero || !close || !hasObserver()) return;
    let heroOut = false;
    let closeIn = false;
    const update = () => setDock(heroOut && !closeIn);
    const a = new IntersectionObserver(
      (es) => {
        for (const e of es) heroOut = !e.isIntersecting && e.boundingClientRect.top < 0;
        update();
      },
      { threshold: 0 },
    );
    const b = new IntersectionObserver(
      (es) => {
        for (const e of es) closeIn = e.isIntersecting;
        update();
      },
      { threshold: 0.2 },
    );
    a.observe(hero);
    b.observe(close);
    return () => {
      a.disconnect();
      b.disconnect();
    };
  }, []);

  const jump = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  };

  const headline = ['Your', 'back', 'of', 'house,'];
  const SEE_IT_WORK = '/l/day/';

  return (
    <div className="mdv-landing mudavym" ref={rootRef}>
      <header className="ld-bar">
        <div className="ld-wrap">
          <Link className="ld-lockup" to="/" aria-label="Mudavym">
            <Seal size={22} />
            <Wordmark size={20} />
          </Link>
          <nav aria-label="Page">
            <a className="ld-nav-hide" href="#how" onClick={(e) => jump(e, 'how')}>
              How it works
            </a>
            <a className="ld-nav-hide" href="#platform" onClick={(e) => jump(e, 'platform')}>
              What it runs
            </a>
            <Link className="ld-nav-hide" to="/story">
              The story
            </Link>
            <Link to="/login">Sign in</Link>
            <Go to={START} className="ld-btn ld-btn-sm" onGo={carryName} />
          </nav>
        </div>
      </header>

      <main>
        {/* Job of the motion: the headline arrives a word at a time so it is read
            before anything moves beside it; then the evening starts. */}
        <section className="ld-hero">
          <div className="ld-wrap">
            <div className="ld-hero-copy">
              <h1>
                {headline.map((w, i) => (
                  <Fragment key={i}>
                    <span className="ld-word ld-h1w" style={{ '--d': i } as CSSProperties}>
                      {w}
                    </span>{' '}
                  </Fragment>
                ))}
                <span className="ld-word ld-seal-word ld-h1w" style={{ '--d': 4 } as CSSProperties}>
                  running itself.
                </span>
              </h1>
              <p className="ld-sub ld-hrise" style={{ '--d': 1 } as CSSProperties}>
                Stock, vendors, invoices, orders, tables, team, menu, POS: one system. It asks before anything
                leaves.
              </p>
              <div className="ld-cta ld-hrise" style={{ '--d': 2 } as CSSProperties}>
                <form
                  className="ld-start"
                  onSubmit={(e) => {
                    e.preventDefault();
                    writeLandingHouseName(houseName);
                    navigate(START);
                  }}
                >
                  <input
                    className="ld-start-name"
                    type="text"
                    name="restaurantName"
                    autoComplete="organization"
                    maxLength={LANDING_NAME_MAX}
                    placeholder="Your restaurant's name"
                    aria-label="Your restaurant's name"
                    value={houseName}
                    onChange={(e) => setHouseName(e.target.value)}
                  />
                  <Go to={START} innerRef={heroCtaRef} onGo={carryName} />
                </form>
                {/* A full page load, not a router link: /l/day/ is a static page
                    under public/ (the trailing slash is what the host serves). */}
                <a className="ld-btn-ghost" href={SEE_IT_WORK}>
                  See it work
                </a>
              </div>
            </div>
            <div className="ld-hero-feed ld-enter" style={{ '--d': 2 } as CSSProperties}>
              <Feed reduced={reduced} />
            </div>
          </div>
        </section>

        <section className="ld-block" id="how">
          <div className="ld-wrap">
            <div className="ld-head">
              <h2>Watch it work.</h2>
              <SlidingPill
                className="ld-views"
                ariaLabel="What to watch"
                role="tablist"
                options={VIEWS}
                value={view}
                onChange={setView}
              />
            </div>
            <div hidden={view !== 'how'}>
              <Delivery reduced={reduced} />
              <p className="ld-note">A sample delivery. The vendor and every price are invented.</p>
            </div>
            <div id="evening" hidden={view !== 'evening'}>
              <Evening reduced={reduced} />
              <p className="ld-note">A sample evening. The bar, the times and the price are invented.</p>
            </div>
            <div id="numbers" className="ld-numbers" hidden={view !== 'numbers'}>
              <Numbers />
              <p className="ld-note">
                Your numbers stay on this page. The starting values are placeholders, not averages, and a month here is
                52 weeks over 12.
              </p>
            </div>
          </div>
        </section>

        <section className="ld-block" id="platform">
          <div className="ld-wrap">
            <div className="ld-head">
              <h2>One system, every part.</h2>
              <p className="ld-note">Every name and number in these pictures is a sample.</p>
            </div>
            {/* Two lists side by side: opening a part pushes only its own column. */}
            <div className="ld-parts">
              {[PARTS.slice(0, Math.ceil(PARTS.length / 2)), PARTS.slice(Math.ceil(PARTS.length / 2))].map((half) => (
            <ul key={half[0].key}>
              {half.map((p) => (
                <li key={p.key}>
                  <details>
                    <summary>
                      <span className="ld-part-icon" aria-hidden="true">
                        {p.icon}
                      </span>
                      <span className="ld-part-name">
                        <b>{p.name}</b>
                        <span>{p.claim}</span>
                      </span>
                      <Plus strokeWidth={2} aria-hidden="true" />
                    </summary>
                    <div className="ld-part-body">
                      <p>{p.body}</p>
                      {p.was ? (
                        <p className="ld-part-was">
                          Instead of: <span>{p.was}</span>
                        </p>
                      ) : null}
                      {p.picture}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
              ))}
            </div>
          </div>
        </section>

        {/* Job of the motion: the reader presses yes and sees what a yes does,
            written down. Nothing is sent from this page. */}
        <section className="ld-block ld-trust">
          <div className="ld-wrap">
            <div data-reveal>
              <h2>Never without you.</h2>
              <ul className="ld-rules">
                <li>Orders and replies to vendors wait for your yes.</li>
                <li>Automatic replies stay off until you turn them on. Then each waits two minutes for you to stop it.</li>
                <li>Order approvals, settings and access changes record who did them and when.</li>
              </ul>
            </div>
            {/* The sent state is an attribute, not a class: a className change from
                React would drop the is-in the reveal observer added. */}
            <div className="ld-approve" data-sent={sent || undefined} data-reveal>
              <div className="ld-approve-head">
                <Mail strokeWidth={2} aria-hidden="true" />
                <div>
                  <b>Draft reply to Larkspur Cellars</b>
                  <span>Written from invoice 20931, line 3</span>
                </div>
              </div>
              <p>
                Hello Marisol, line 3 was billed at $22.50 a bottle. We agreed $19.80. Could you credit the $32.40?
              </p>
              <div className="ld-approve-row">
                {sent ? (
                  <>
                    <span className="ld-approve-done" role="status">
                      <Check strokeWidth={2.5} aria-hidden="true" /> Sent by you, 4:12 pm
                    </span>
                    <button type="button" className="ld-btn-ghost" onClick={() => setSent(false)}>
                      Undo
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="ld-btn" onClick={() => setSent(true)}>
                      Approve and send
                    </button>
                    <span className="ld-approve-hint">Try it. Nothing leaves this page.</span>
                  </>
                )}
              </div>
              <p className="ld-approve-log" aria-hidden={!sent}>
                Logged: approved by you.
              </p>
            </div>
          </div>
        </section>

        <section className="ld-block ld-faq" id="faq">
          <div className="ld-wrap">
            <h2>Straight answers.</h2>
            <div className="ld-faq-list">
              {FAQ.map(([q, a]) => (
                <Question key={q} q={q}>
                  <p>{a}</p>
                </Question>
              ))}
              <Question q="What happens to our data?" id="data">
                <ul className="ld-data-list">
                  {KEPT.map(([icon, title, body]) => (
                    <li key={title}>
                      <span className="ld-data-icon" aria-hidden="true">
                        {icon}
                      </span>
                      <b>{title}</b>
                      <p>{body}</p>
                    </li>
                  ))}
                </ul>
              </Question>
              <Question q="What are you building toward?" id="goals">
                <ul className="ld-goal-list">
                  {GOALS.map(([was, now]) => (
                    <li key={was}>
                      <span className="ld-goal-was">{was}</span>
                      <ArrowRight className="ld-goal-arrow" strokeWidth={2} aria-hidden="true" />
                      <span className="ld-goal-now">{now}</span>
                    </li>
                  ))}
                </ul>
                <ol className="ld-road">
                  {ROAD.map(([when, title, body], i) => (
                    <li key={when} className={i === 0 ? 'is-here' : undefined}>
                      <span className="ld-road-when">{when}</span>
                      <b>{title}</b>
                      <p>{body}</p>
                    </li>
                  ))}
                </ol>
                <p>
                  The goal behind all of it: a back of house that runs itself, so the people in it can stay with the
                  guests.
                </p>
              </Question>
              <Question q="Will it call our vendors?" id="calls">
                <div className="ld-call">
                  <p>
                    Not built yet, and no date. It will ask for a better price, chase a late delivery or follow up on a
                    credit. It agrees to nothing without your yes.
                  </p>
                  <Call />
                  <p className="ld-note">A sample call: the bar, the vendor and the words are invented.</p>
                </div>
              </Question>
            </div>
          </div>
        </section>

        <section className="ld-block ld-close" ref={closeRef}>
          <div className="ld-wrap" data-reveal>
            <h2>Free for the first houses.</h2>
            <p>We have not decided what comes after. Photograph your menu and start tonight.</p>
            <div className="ld-cta">
              <Go to={START} onGo={carryName} />
              <Link className="ld-btn-ghost" to={JOIN}>
                I have an invite code
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="ld-foot">
        <div className="ld-wrap">
          <Link className="ld-lockup" to="/" aria-label="Mudavym home">
            <Seal size={22} />
            <Wordmark size={20} />
          </Link>
          <nav aria-label="Legal">
            <Link to="/story">The story</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
          </nav>
        </div>
      </footer>

      <div className={'ld-dock' + (dock ? ' is-on' : '')} aria-hidden={!dock}>
        <Go to={START} className="ld-btn ld-btn-wide" tabIndex={dock ? undefined : -1} onGo={carryName} />
      </div>
    </div>
  );
}

export default Landing;
