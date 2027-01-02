import { newsSince, profitStrip, recentProfit, spanSince, type TodayEvent } from '../../domain/today';
import { formatSignedMoney, plural } from '../format';
import { newsWords, sinceWords } from '../itemWords';
import { ProfitStrip, Tally } from './charts';
import { signClass } from './shared';

/** Profit since the last visit, or lately when nothing sold, over bars that show which days it covers. The counts under it are what's new. */
export function NewsHeadline({ events, since, now, dropped = 0, toPair = 0, heading = false }: {
  events: TodayEvent[]; since?: string; now: Date; dropped?: number; toPair?: number;
  /** When it's what the page opens on, it's the page's heading. */
  heading?: boolean;
}) {
  const Figure = heading ? 'h1' : 'p';
  const news = since === undefined ? undefined : newsSince(events, since);
  const recent = recentProfit(events, now);
  const sinceVisit = news?.net !== undefined;
  const net = news?.net ?? recent?.net;
  const bars = sinceVisit ? profitStrip(events, spanSince(since!, now), now, since) : recent && profitStrip(events, recent.days, now);
  const words = news && (!news.quiet ? `New ${sinceWords(since!, now)}: ${[newsWords(news), dropped > 0 && `${plural(dropped, 'order')} dropped`].filter(Boolean).join(', ')}.`
    : dropped + toPair === 0 ? `Nothing new ${sinceWords(since!, now)}.` : '');
  if (!heading && net === undefined) return null;
  return (
    <div className="news-headline">
      {net === undefined ? heading && <h1 className="headline words">Today</h1> : (
        <Figure className={`headline num ${signClass(net)}`}>{formatSignedMoney(net)}<span className="sr"> {sinceVisit ? sinceWords(since!, now) : `in the last ${recent!.days} days`}</span></Figure>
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
