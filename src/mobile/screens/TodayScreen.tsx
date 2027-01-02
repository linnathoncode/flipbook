import { useRef, useState, type ReactNode } from 'react';
import type { Journal } from '../../app/actions';
import { groupByDay, newsSince, profitStrip, recentProfit, spanSince, stageOf, unlocksAhead, type EventDay, type TodayEvent } from '../../domain/today';
import type { SheetRow } from '../../domain/listFilters';
import { signClass } from '../../ui/components/shared';
import type { SyncProps } from '../../ui/components/TitleBar';
import { formatMoney, formatSignedMoney, plural } from '../../ui/format';
import { usePullToSync } from '../usePullToSync';
import { dayName, holdShare, newsWords, phoneName, sinceWords, unlockWhen } from '../words';
import { LockRing, ProfitStrip, Tally, weekdayLetter } from './charts';
import { DropCard } from './DropCard';
import { PairCard } from './PairCard';
import { Glyph } from './Glyph';
import { Picture, SettingsButton, SyncButton, SyncProblem } from './parts';

interface Props {
  journal: Journal;
  events: TodayEvent[];
  /** The Flips sheet, for what's coming up. */
  flips: SheetRow[];
  now: Date;
  since?: string;
  sync: SyncProps;
  updateReady: boolean;
  onOpen: (row: SheetRow) => void;
  onOpenStage: (stage: 'listed' | 'ready' | 'locked') => void;
  onSettings: () => void;
  onChange: () => Promise<void>;
  onSay: (text: string) => void;
}

/** About a screenful of days; the rest come on request. */
const FIRST_EVENTS = 20;
const MORE_EVENTS = 40;
const FIRST_PAIRS = 2;
/** Pictures that fit above one day. */
const DAY_PICTURES = 3;

export function TodayScreen({ journal, events, flips, now, since, sync, updateReady, onOpen, onOpenStage, onSettings, onChange, onSay }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const { pulled, ready } = usePullToSync(scroller, sync.onSync);
  const [limit, setLimit] = useState(FIRST_EVENTS);
  const [allPairs, setAllPairs] = useState(false);
  const days = groupByDay(events.slice(0, limit));
  // The last day shown may be cut short, so its total would be too.
  const cut = events.length > limit ? days.at(-1) : undefined;
  const today = days[0] && dayName(days[0].events[0]!.at, now) === 'Today' ? days[0] : undefined;
  const earlier = today ? days.slice(1) : days;
  const pairs = allPairs ? journal.review : journal.review.slice(0, FIRST_PAIRS);

  const day = (group: EventDay) => (
    <section key={group.day} className="day">
      <h2>{dayName(group.events[0]!.at, now)}{group !== cut && group.net !== undefined && group.sold > 1 && <span className={`n ${signClass(group.net)}`}>{formatSignedMoney(group.net)}</span>}</h2>
      {group.events.map((event) => <EventRow key={event.key} event={event} fresh={since !== undefined && Date.parse(event.at) > Date.parse(since)} onOpen={() => onOpen(event.row)} />)}
    </section>
  );

  return (
    <div className="screen" ref={scroller}>
      <div className="pull" style={{ height: pulled }} aria-hidden="true">{pulled > 12 && <span data-ready={ready || undefined} style={{ rotate: `${pulled * 4}deg` }}><Glyph name="sync" /></span>}</div>
      <header className="today-head">
        <Headline events={events} since={since} now={now} dropped={journal.orders.dropped.length} toPair={journal.review.length} />
        <div className="today-tools">
          <SyncButton sync={sync} now={now} />
          <SettingsButton onClick={onSettings} updateReady={updateReady} />
        </div>
      </header>
      <SyncProblem sync={sync} />
      {journal.orders.dropped.map((order) => (
        <DropCard key={order.tradeIds.join()} dropped={order} item={events.find(({ row }) => row.item.marketHashName === order.order.name)?.row.item} onChange={onChange} onResult={onSay} />
      ))}
      {pairs.map((entry) => (
        <PairCard key={entry.sell.id} entry={entry} feeRate={journal.settings.feeRate} onFailed={onSay}
          onPaired={(name) => {
            void onChange();
            onSay(`Paired. ${name} is a flip now.`);
          }} />
      ))}
      {journal.review.length > pairs.length && (
        <button type="button" className="more" onClick={() => setAllPairs(true)}>{plural(journal.review.length - pairs.length, 'more sale')} to pair</button>
      )}
      {today && day(today)}
      <ComingUp flips={flips} now={now} onOpen={onOpen} onOpenStage={onOpenStage} />
      {earlier.map(day)}
      {events.length === 0 && <p className="nothing">Your sales, buys and unlocks show up here after the first sync.</p>}
      {events.length > limit && <button type="button" className="more" onClick={() => setLimit(limit + MORE_EVENTS)}>Show older</button>}
    </div>
  );
}

/** Profit since the last visit, or lately when nothing sold, over bars that show which days it covers. The counts under it are what's new. */
function Headline({ events, since, now, dropped, toPair }: { events: TodayEvent[]; since?: string; now: Date; dropped: number; toPair: number }) {
  const news = since === undefined ? undefined : newsSince(events, since);
  const recent = recentProfit(events, now);
  const sinceVisit = news?.net !== undefined;
  const net = news?.net ?? recent?.net;
  const bars = sinceVisit ? profitStrip(events, spanSince(since!, now), now, since) : recent && profitStrip(events, recent.days, now);
  const words = news && (!news.quiet ? `New ${sinceWords(since!, now)}: ${[newsWords(news), dropped > 0 && `${plural(dropped, 'order')} dropped`].filter(Boolean).join(', ')}.`
    : dropped + toPair === 0 ? `Nothing new ${sinceWords(since!, now)}.` : '');
  return (
    <div className="today-figure">
      {net === undefined ? <h1 className="headline words">Today</h1> : (
        <h1 className={`headline n ${signClass(net)}`}>{formatSignedMoney(net)}<span className="sr"> {sinceVisit ? sinceWords(since!, now) : `in the last ${recent!.days} days`}</span></h1>
      )}
      {words && <p className="sr">{words}</p>}
      {bars && <ProfitStrip bars={bars} now={now} />}
      {news && !news.quiet && (
        <div className="tallies" aria-hidden="true">
          <i className="new-dot" />
          <Tally icon="sold" count={news.sold} label="sold" tone="pos" />
          <Tally icon="ready" count={news.unlocked} label="unlocked" />
          <Tally icon="bought" count={news.bought} label="bought" />
          <Tally icon="listed" count={news.listed} label="listed" />
          <Tally icon="order" count={dropped} label="dropped" tone="gone" />
        </div>
      )}
    </div>
  );
}

const EVENT_ICON = { sold: 'sold', bought: 'bought', unlocked: 'ready', listed: 'listed' } as const;
const EVENT_WORD = { sold: 'Sold', bought: 'Bought', unlocked: 'Unlocked', listed: 'Listed' } as const;

/** What happened is the badge on the picture. */
function EventRow({ event, fresh, onOpen }: { event: TodayEvent; fresh: boolean; onOpen: () => void }) {
  const { row, kind, counted } = event;
  const name = phoneName(row.item, (row.sell ?? row.buy)?.source);
  const net = kind === 'sold' && counted ? row.net : undefined;
  const expected = kind === 'listed' ? row.listing!.net : undefined;
  const price = kind === 'sold' ? row.sellPrice : kind === 'bought' ? row.buyPrice : undefined;
  return (
    <button type="button" className="item-row" onClick={onOpen}
      aria-label={[`${EVENT_WORD[kind]} ${name.main}`, name.kind, net !== undefined ? formatSignedMoney(net) : expected !== undefined ? `${formatSignedMoney(expected)} if it sells` : price !== undefined && formatMoney(price), fresh && 'new since you last looked'].filter(Boolean).join(', ')}>
      <span className="pic-slot"><Picture item={row.item} /><span className={`event-badge ${kind}`}><Glyph name={EVENT_ICON[kind]} /></span></span>
      <span className="item-words">
        <span className="item-name">{name.main}{fresh && <i className="new-dot" />}</span>
        <span className="item-sub"><span>{name.kind}</span><EventMark event={event} /></span>
      </span>
      {net !== undefined ? <span className={`figure ${signClass(net)}`}>{formatSignedMoney(net)}</span>
        : expected !== undefined ? <span className="figure expected">{formatSignedMoney(expected)}</span>
          : <span className="figure quiet">{price === undefined ? '' : formatMoney(price)}</span>}
    </button>
  );
}

/** The prices a sale or a listing sits between. */
function EventMark({ event: { kind, row } }: { event: TodayEvent }) {
  if (kind === 'sold' && row.status === 'sale') return <span>no buy on record</span>;
  const to = kind === 'sold' ? row.sellPrice : kind === 'listed' ? row.listing!.price : undefined;
  return to === undefined || row.buyPrice === undefined ? null : <span className="mark n">{formatMoney(row.buyPrice)}<Glyph name="to" />{formatMoney(to)}</span>;
}

/** The week ahead with each locked item on the day it unlocks, then how many items wait at each step to a sale. */
function ComingUp({ flips, now, onOpen, onOpenStage }: { flips: SheetRow[]; now: Date } & Pick<Props, 'onOpen' | 'onOpenStage'>) {
  const at = (stage: 'listed' | 'ready' | 'locked') => flips.filter((row) => stageOf(row) === stage);
  const [locked, ready, listed] = [at('locked'), at('ready'), at('listed')];
  if (listed.length + ready.length + locked.length === 0) return null;
  const expected = listed.reduce((sum, row) => sum + row.listing!.net, 0);
  const { days } = unlocksAhead(locked, now);
  return (
    <section className="day">
      <h2>Coming up</h2>
      {days.some(({ rows }) => rows.length > 0) && (
        <ol className="week">
          {days.map(({ date, rows }, i) => (
            <li key={date.getTime()} data-now={i === 0 || undefined}>
              {rows.slice(0, DAY_PICTURES).map((row) => {
                const name = phoneName(row.item, row.buy?.source);
                const { until } = row.tradeHold!;
                return (
                  <button key={row.key} type="button" onClick={() => onOpen(row)} aria-label={`${name.main}, ${name.kind}, unlocks ${unlockWhen(until, now)}`}>
                    <Picture item={row.item} />
                  </button>
                );
              })}
              {rows.length > DAY_PICTURES && <button type="button" className="rest" onClick={() => onOpenStage('locked')} aria-label={`${rows.length - DAY_PICTURES} more unlock that day`}>+{rows.length - DAY_PICTURES}</button>}
              <span aria-hidden="true">{weekdayLetter(date)}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="steps">
        <Step label="Locked" count={locked.length} onOpen={() => onOpenStage('locked')}>
          {locked.length > 0 ? <LockRing share={Math.max(...locked.map((row) => holdShare(row.tradeHold!.until, now)))} /> : <Glyph name="locked" />}
        </Step>
        <Step label="Ready" count={ready.length} onOpen={() => onOpenStage('ready')}><Glyph name="ready" /></Step>
        <Step label="Listed" count={listed.length} onOpen={() => onOpenStage('listed')} extra={listed.length > 0 ? formatSignedMoney(expected) : undefined}><Glyph name="listed" /></Step>
      </div>
    </section>
  );
}

function Step({ label, count, extra, onOpen, children }: { label: string; count: number; extra?: string; onOpen: () => void; children: ReactNode }) {
  return (
    <button type="button" disabled={count === 0} onClick={onOpen}>
      <span>{children}<b>{count}</b></span>
      <span className="quiet">{label}</span>
      {extra && <span className="n expected">{extra}<span className="sr"> if all sell</span></span>}
    </button>
  );
}
