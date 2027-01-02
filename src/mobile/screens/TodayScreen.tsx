import { useRef, useState } from 'react';
import type { Journal } from '../../app/actions';
import { groupByDay, newsSince, recentProfit, stageOf, type EventDay, type TodayEvent } from '../../domain/today';
import type { SheetRow } from '../../domain/listFilters';
import { DroppedOrders } from '../../ui/components/DroppedOrders';
import { signClass } from '../../ui/components/shared';
import type { SyncProps } from '../../ui/components/TitleBar';
import { formatMoney, formatSignedMoney, plural } from '../../ui/format';
import { usePullToSync } from '../usePullToSync';
import { dayName, newsWords, phoneName, sinceWords, unlockWhen } from '../words';
import { PairCard } from './PairCard';
import { Glyph, Picture, SettingsButton, SyncLine } from './parts';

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
const COMING = 3;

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
      <div className="pull" style={{ height: pulled }} aria-hidden="true">{pulled > 12 && <span>{ready ? 'Let go to sync' : 'Pull to sync'}</span>}</div>
      <header className="today-head">
        <Headline events={events} since={since} now={now} dropped={journal.orders.dropped.length} toPair={journal.review.length} />
        <SettingsButton onClick={onSettings} updateReady={updateReady} />
      </header>
      <SyncLine sync={sync} />
      <DroppedOrders dropped={journal.orders.dropped} onChange={onChange} onResult={onSay} />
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

/** What changed since the last visit. With nothing new it says so and shows recent profit instead. */
function Headline({ events, since, now, dropped, toPair }: { events: TodayEvent[]; since?: string; now: Date; dropped: number; toPair: number }) {
  const news = since === undefined ? undefined : newsSince(events, since);
  const recent = recentProfit(events, now);
  if (news && !news.quiet) {
    const words = [newsWords(news), dropped > 0 && `${plural(dropped, 'order')} dropped`].filter(Boolean).join(', ');
    return (
      <div>
        <h1>New {sinceWords(since!, now)}</h1>
        {news.net === undefined ? <strong className="headline words">{words}</strong> : (
          <>
            <strong className={`headline n ${signClass(news.net)}`}>{formatSignedMoney(news.net)}</strong>
            <p>{words}</p>
          </>
        )}
      </div>
    );
  }
  // The cards below may be new themselves, so "nothing new" would be wrong above them.
  const waiting = dropped + toPair;
  const title = waiting > 0 ? `${plural(waiting, 'thing')} to sort out` : news ? `Nothing new ${sinceWords(since!, now)}` : 'Today';
  return (
    <div>
      <h1>{title}</h1>
      {recent && (
        <>
          <strong className={`headline n ${signClass(recent.net)}`}>{formatSignedMoney(recent.net)}</strong>
          <p>in the last {recent.days} days, from {plural(recent.sold, 'flip')}</p>
        </>
      )}
    </div>
  );
}

function EventRow({ event, fresh, onOpen }: { event: TodayEvent; fresh: boolean; onOpen: () => void }) {
  const { row, kind, counted } = event;
  const name = phoneName(row.item, (row.sell ?? row.buy)?.source);
  const label = { sold: 'Sold', bought: 'Bought', unlocked: 'Unlocked', listed: 'Listed' }[kind];
  return (
    <button type="button" className="item-row event" onClick={onOpen}>
      <span className="pic-slot"><Picture item={row.item} /></span>
      <span className="item-words">
        <span className="item-name"><span className="verb">{label}</span> {name.main}{fresh && <i className="new-dot" role="img" aria-label="New since you last looked" />}</span>
        <span className="item-sub">{name.kind && `${name.kind}, `}{eventDetail(event)}</span>
      </span>
      {kind === 'sold' && counted && row.net !== undefined
        ? <span className={`figure ${signClass(row.net)}`}>{formatSignedMoney(row.net)}</span>
        : <span className="figure quiet">{kind === 'unlocked' ? '' : formatMoney(kind === 'sold' ? row.sellPrice : kind === 'listed' ? row.listing!.price : row.buyPrice)}</span>}
    </button>
  );
}

function eventDetail({ kind, row }: TodayEvent): string {
  if (kind === 'sold') {
    if (row.status === 'sale') return 'no buy on record';
    return `${formatMoney(row.buyPrice)} to ${formatMoney(row.sellPrice)}`;
  }
  if (kind === 'unlocked') return stageOf(row) === 'listed' ? 'listed now' : 'ready to list';
  if (kind === 'listed') return `paid ${formatMoney(row.buyPrice)}`;
  return row.tradeHold ? 'locked for now' : row.status === 'open' ? 'still yours' : 'sold since';
}

/** What to expect next, so a day without sales still has something in it. */
function ComingUp({ flips, now, onOpen, onOpenStage }: { flips: SheetRow[]; now: Date } & Pick<Props, 'onOpen' | 'onOpenStage'>) {
  const listed = flips.filter((row) => stageOf(row) === 'listed');
  const ready = flips.filter((row) => stageOf(row) === 'ready');
  const locked = flips.filter((row) => stageOf(row) === 'locked').sort((a, b) => a.tradeHold!.until.localeCompare(b.tradeHold!.until));
  if (listed.length + ready.length + locked.length === 0) return null;
  const expected = listed.reduce((sum, row) => sum + row.listing!.net, 0);
  return (
    <section className="day">
      <h2>Coming up</h2>
      {locked.slice(0, COMING).map((row) => {
        const name = phoneName(row.item, row.buy?.source);
        return (
          <button key={row.key} type="button" className="line" onClick={() => onOpen(row)}>
            <span>{name.main} <span className="quiet">{name.kind}</span></span>
            <span className="notice">unlocks {unlockWhen(row.tradeHold!.until, now)}</span>
          </button>
        );
      })}
      {locked.length > COMING && <button type="button" className="line" onClick={() => onOpenStage('locked')}><span>{locked.length - COMING} more locked</span><Glyph name="next" /></button>}
      {ready.length > 0 && <button type="button" className="line" onClick={() => onOpenStage('ready')}><span>{plural(ready.length, 'item')} ready to list</span><Glyph name="next" /></button>}
      {listed.length > 0 && (
        <button type="button" className="line" onClick={() => onOpenStage('listed')}>
          <span>{plural(listed.length, 'item')} listed</span>
          <span><span className="n expected">{formatSignedMoney(expected)}</span> <span className="quiet">if {listed.length === 1 ? 'it sells' : 'all sell'}</span></span>
        </button>
      )}
    </section>
  );
}
