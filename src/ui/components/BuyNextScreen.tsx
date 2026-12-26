import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { Journal } from '../../app/actions';
import { journalHistory, nextToCheck } from '../../app/buyNext';
import { buildIdeas, marketNow, shortlist, usualPrices, type MarketCheck, type OrderIdea, type SnipeIdea } from '../../domain/buyNext';
import { centsToDollars } from '../../domain/profit';
import type { PriceQuote } from '../../domain/prices';
import type { Item } from '../../domain/types';
import { CSFLOAT_ORIGIN } from '../../io/csfloatSync';
import { cautions, orderWhy, passWords, snipeWhy, STRENGTH } from '../buyNextWords';
import { formatFloat, formatMoney, formatPercent, formatSignedMoney, formatTimeAgo, plural } from '../format';
import { rarityColor } from '../rarity';
import type { BuyNextState } from '../useBuyNext';
import { usePreference } from '../usePreference';
import { SteamImage } from './SheetCells';
import { itemTitle, signClass } from './shared';
import { Signal } from './Signal';
import { TitleBar, type SyncProps } from './TitleBar';

const TARGETS = [0.05, 0.1, 0.15, 0.2] as const;
/** Smaller gaps tend to be eaten by a week of trade hold. */
const DEFAULT_TARGET = 0.1;
const SHOWN = 10;
const QUOTE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface Props {
  journal: Journal;
  sync: SyncProps;
  market: BuyNextState;
}

export function BuyNextScreen({ journal, sync, market }: Props) {
  const { checks, progress, note, error, run } = market;
  const [target, setTarget] = usePreference<number>('buy-next-target', DEFAULT_TARGET);
  const [limit, setLimit] = usePreference<number | null>('buy-next-max', null);
  // Moves on with every check, so ideas age while the page stays open.
  const now = useMemo(() => new Date(), [journal, checks]);
  const { flips, openBuys, history } = useMemo(() => journalHistory(journal, now), [journal, now]);
  const usual = useMemo(() => usualPrices(flips, openBuys), [flips, openBuys]);
  const maxCents = limit ?? usual.maxCents;

  const ideas = useMemo(
    () => buildIdeas(checks, history, { feeRate: journal.settings.feeRate, target, maxCents, now }),
    [checks, history, journal.settings.feeRate, target, maxCents, now],
  );
  const candidates = useMemo(() => shortlist(history, flips, { maxCents }), [history, flips, maxCents]);
  const upNext = useMemo(() => nextToCheck(candidates, new Map(checks.map((check) => [check.name, check])), now), [candidates, checks, now]);

  const byName = useMemo(() => new Map(checks.map((check) => [check.name, check])), [checks]);
  const marketOf = (name: string) => <MarketLine check={byName.get(name)} quote={journal.prices.get(name)} now={now} />;

  const newest = checks.reduce<string | undefined>((latest, { checkedAt }) => (!latest || checkedAt > latest ? checkedAt : latest), undefined);
  const busy = progress !== undefined || sync.syncState.kind === 'syncing' || sync.rowPricing || sync.pricing !== undefined;
  const nothing = checks.length > 0 && ideas.orders.length === 0 && ideas.snipes.length === 0;

  const waiting = (
    <ul className="bn-list">
      {upNext.map(({ name, item, record }) => (
        <li key={name}>
          <ItemName name={name} item={item} />
          <span className="hint">{plural(record.count, 'flip')} · {formatPercent(record.roi * 100)}{record.medianDays !== undefined && ` · ${plural(Math.round(record.medianDays), 'day')}`}</span>
          {marketOf(name)}
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <header className="top">
        <TitleBar title="Buy next" {...sync} />
        <div className="bn-controls">
          <div className="bn-field">
            <span className="flabel" id="bn-target">Aim for</span>
            <div className="seg" role="group" aria-labelledby="bn-target" title="Profit after the seller fee">
              {TARGETS.map((option) => (
                <button key={option} aria-pressed={target === option} onClick={() => setTarget(option)}>{Math.round(option * 100)}%</button>
              ))}
            </div>
          </div>
          <PriceLimit key={maxCents} cents={maxCents} onChange={setLimit} />
          <button className="btn pri" onClick={() => run({ target, maxCents })} disabled={busy}>
            {progress ? 'Checking' : 'Check prices'}
          </button>
          {progress ? (
            <span className="sync has-signal" role="status"><Signal /> Asking CSFloat, {Math.floor((progress.done / progress.total) * 100)}%</span>
          ) : error ? (
            <span className="bn-status neg" role="alert">{error}</span>
          ) : (
            <span className="bn-status" role="status">
              {note ?? (newest ? `Checked ${formatTimeAgo(newest)}` : 'Takes about a minute.')}
            </span>
          )}
        </div>
      </header>
      <div className="page buy-next">
        {nothing && !progress && (
          <p className="note flush">Nothing clears {Math.round(target * 100)}% right now. Try a lower aim, or check again later.</p>
        )}
        {ideas.snipes.length > 0 && (
          <Section title="Snipe">
            {ideas.snipes.slice(0, SHOWN).map((idea) => <SnipeRow key={`${idea.name} ${idea.listingId}`} idea={idea} market={marketOf(idea.name)} />)}
          </Section>
        )}
        {ideas.orders.length > 0 && (
          <Section title="Put a buy order on">
            {ideas.orders.slice(0, SHOWN).map((idea) => <OrderRow key={idea.name} idea={idea} market={marketOf(idea.name)} />)}
          </Section>
        )}
        {ideas.passed.length > 0 && (
          <Section title="Checked, not worth it now">
            <ul className="bn-list">
              {ideas.passed.map(({ name, item, reason }) => (
                <li key={name}>
                  <ItemName name={name} item={item} />
                  <span className="hint">{passWords(reason)}</span>
                  {marketOf(name)}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {upNext.length > 0 ? (checks.length > 0 ? (
          <details className="bn-passed">
            <summary>Not checked yet ({upNext.length})</summary>
            {waiting}
          </details>
        ) : <Section title="Worth checking">{waiting}</Section>
        ) : candidates.length === 0 && (
          <Section title="Worth checking">
            <p className="note flush">
              {history.flips === 0 ? 'No finished flips yet, so a check goes by CSFloat alone.' : 'None of your flips under this price have made money yet, so a check goes by CSFloat alone.'}
            </p>
          </Section>
        )}
      </div>
    </>
  );
}

/** What's for sale of an item on CSFloat, cheapest first. */
function searchUrl(name: string): string {
  return `${CSFLOAT_ORIGIN}/search?${new URLSearchParams({ market_hash_name: name, sort_by: 'lowest_price', type: 'buy_now' })}`;
}

function SnipeRow({ idea, market }: { idea: SnipeIdea; market: ReactNode }) {
  return (
    <IdeaRow idea={idea} market={market} priceLabel="Listed at" why={snipeWhy(idea)} href={`${CSFLOAT_ORIGIN}/item/${encodeURIComponent(idea.listingId)}`} action="Open listing"
      sub={idea.floatValue === undefined ? undefined : `Float ${formatFloat(idea.floatValue)}`} />
  );
}

function OrderRow({ idea, market }: { idea: OrderIdea; market: ReactNode }) {
  return (
    <IdeaRow idea={idea} market={market} priceLabel="Offer" why={orderWhy(idea)} href={searchUrl(idea.name)} action="Open on CSFloat"
      sub={idea.capCents > idea.priceCents ? `Up to ${formatMoney(centsToDollars(idea.capCents))}` : 'No higher'} />
  );
}

interface IdeaRowProps {
  idea: OrderIdea | SnipeIdea;
  market: ReactNode;
  priceLabel: string;
  sub?: string;
  why: string;
  href: string;
  action: string;
}

function IdeaRow({ idea, market, priceLabel, sub, why, href, action }: IdeaRowProps) {
  const { label, hint } = STRENGTH[idea.strength];
  const [warning, ...more] = cautions(idea);
  const net = centsToDollars(idea.netCents);
  return (
    <article className="bn-idea">
      <TileLink item={idea.item} href={href} />
      <h3><a className="nm-link" href={href} target="_blank" rel="noreferrer"><ItemTitle item={idea.item} /></a> <span className={`bn-strength ${idea.strength}`} title={hint}>{label}</span></h3>
      <dl className="bn-figures">
        <div><dt>{priceLabel}</dt><dd className="bn-price">{formatMoney(centsToDollars(idea.priceCents))}</dd><dd className="bn-sub">{sub}</dd></div>
        <div><dt>Sells for</dt><dd>{formatMoney(centsToDollars(idea.resaleCents))}</dd><dd className="bn-sub">before the fee</dd></div>
        <div><dt>You'd keep</dt><dd className={signClass(net)}>{formatSignedMoney(net)}</dd><dd className="bn-sub">{formatPercent(idea.roi * 100)}</dd></div>
      </dl>
      <div className="bn-why">
        {market}
        {warning && <p className="bn-caution">{warning}</p>}
        <details>
          <summary>Why</summary>
          <p>{[why, ...more].join(' ')}</p>
        </details>
        <a className="market-link" href={href} target="_blank" rel="noreferrer" aria-label={`${action}: ${idea.name} (opens in a new tab)`}>{action} <span aria-hidden="true">↗</span></a>
      </div>
    </article>
  );
}

/** What CSFloat had at the last check. Items not checked yet show the journal's own price, if it has a recent one. */
function MarketLine({ check, quote, now }: { check?: MarketCheck; quote?: PriceQuote; now: Date }) {
  const money = (cents: number) => <b>{formatMoney(centsToDollars(cents))}</b>;
  if (!check) {
    if (quote?.priceCents === undefined || now.getTime() - Date.parse(quote.fetchedAt) > QUOTE_MAX_AGE_MS) return null;
    return <p className="bn-market"><span>Lowest {money(quote.priceCents)}</span><span>{formatTimeAgo(quote.fetchedAt)}</span></p>;
  }
  const { lowest, bids, lastSale, perWeek } = marketNow(check, now);
  return (
    <p className="bn-market" title={`Checked ${formatTimeAgo(check.checkedAt)}`}>
      <span>Lowest {lowest
        ? <a className="nm-link" href={`${CSFLOAT_ORIGIN}/item/${encodeURIComponent(lowest.id)}`} target="_blank" rel="noreferrer">{money(lowest.priceCents)}</a>
        : 'none listed'}</span>
      <span>Top order {!bids.known ? 'unknown' : bids.topCents === undefined ? 'none' : money(bids.topCents)}</span>
      {lastSale && <span>Last sale {money(lastSale.priceCents)}, {formatTimeAgo(lastSale.at)}</span>}
      <span>{Math.round(perWeek) || 'Under 1'} sold a week</span>
    </p>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

function ItemTitle({ item }: { item: Item }) {
  const title = itemTitle(item);
  return <>{title.name}{title.detail && <> <span className="wear">{title.detail}</span></>}</>;
}

/** The picture opens the same page as the name beside it, so only the name is announced and tabbed to. */
function TileLink({ item, href }: { item: Item; href: string }) {
  return (
    <a className="tile" style={{ '--r': rarityColor(item) ?? 'var(--rule)' } as CSSProperties} href={href} target="_blank" rel="noreferrer" tabIndex={-1} aria-hidden="true">
      <SteamImage iconUrl={item.iconUrl} width={128} height={96} />
    </a>
  );
}

function ItemName({ name, item }: { name: string; item: Item }) {
  const href = searchUrl(name);
  return (
    <span className="itm">
      <TileLink item={item} href={href} />
      <a className="nm nm-link" href={href} target="_blank" rel="noreferrer" aria-label={`View CSFloat listings for ${name} (opens in a new tab)`}><ItemTitle item={item} /></a>
    </span>
  );
}

function PriceLimit({ cents, onChange }: { cents: number; onChange: (cents: number) => void }) {
  const [text, setText] = useState(String(cents / 100));
  const save = () => {
    const dollars = Number(text);
    if (Number.isFinite(dollars) && dollars >= 1) onChange(Math.round(dollars * 100));
    else setText(String(cents / 100));
  };
  return (
    <label className="bn-field">
      <span className="flabel">Up to $</span>
      <input className="search bn-limit" inputMode="decimal" value={text} aria-label="Most to pay for one item, in dollars"
        onChange={(event) => setText(event.target.value)} onBlur={save}
        onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
    </label>
  );
}
