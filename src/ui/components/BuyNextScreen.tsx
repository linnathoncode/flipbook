import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { Journal } from '../../app/actions';
import { journalHistory, nextToCheck } from '../../app/buyNext';
import { buildIdeas, shortlist, usualPrices, type OrderIdea, type SnipeIdea } from '../../domain/buyNext';
import { centsToDollars } from '../../domain/profit';
import type { Item } from '../../domain/types';
import { CSFLOAT_ORIGIN } from '../../io/csfloatSync';
import { cautions, orderWhy, passWords, recordWords, snipeWhy, STRENGTH } from '../buyNextWords';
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

  const newest = checks.reduce<string | undefined>((latest, { checkedAt }) => (!latest || checkedAt > latest ? checkedAt : latest), undefined);
  const busy = progress !== undefined || sync.syncState.kind === 'syncing' || sync.rowPricing || sync.pricing !== undefined;
  const nothing = checks.length > 0 && ideas.orders.length === 0 && ideas.snipes.length === 0;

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
              {note ?? (newest ? `Checked ${formatTimeAgo(newest)}. Another check looks at the next items down.` : 'Takes about a minute.')}
            </span>
          )}
        </div>
      </header>
      <div className="page buy-next">
        {checks.length === 0 && (
          <p className="note flush">
            flipbook starts from what you've flipped well, then asks CSFloat what each one really sells for and what buyers offer.
            It also looks through the biggest discounts in your price range. It only recommends; you place the orders.
          </p>
        )}
        {nothing && !progress && (
          <p className="note flush">Nothing clears {Math.round(target * 100)}% right now. Try a lower aim, or check again later.</p>
        )}
        {ideas.snipes.length > 0 && (
          <Section title="Snipe" hint="On sale for less than close copies sold for. These go fast.">
            {ideas.snipes.slice(0, SHOWN).map((idea) => <SnipeRow key={`${idea.name} ${idea.listingId}`} idea={idea} />)}
          </Section>
        )}
        {ideas.orders.length > 0 && (
          <Section title="Put a buy order on" hint="Cheaper, but you wait, and the seller picks the copy. Priced for an ordinary one.">
            {ideas.orders.slice(0, SHOWN).map((idea) => <OrderRow key={idea.name} idea={idea} />)}
          </Section>
        )}
        {upNext.length > 0 ? (
          <Section title={checks.length ? 'Next to check' : 'Worth checking'} hint="Your flips with the best return for the time they took. Few flips count for less, old ones too.">
            <ul className="bn-list">
              {upNext.map(({ name, item, record }) => (
                <li key={name}>
                  <ItemName item={item} />
                  <span className="hint">Flipped {recordWords(record)}{record.medianDays !== undefined && `, usually sold after ${plural(Math.round(record.medianDays), 'day')}`}</span>
                </li>
              ))}
            </ul>
          </Section>
        ) : candidates.length === 0 && (
          <Section title="Worth checking" hint="">
            <p className="note flush">
              {history.flips === 0 ? 'No finished flips yet, so a check goes by CSFloat alone.' : 'None of your flips under this price have made money yet, so a check goes by CSFloat alone.'}
            </p>
          </Section>
        )}
        {ideas.passed.length > 0 && (
          <details className="bn-passed">
            <summary>Checked and left out ({ideas.passed.length})</summary>
            <ul className="bn-list">
              {ideas.passed.map(({ name, item, reason }) => (
                <li key={name}>
                  <ItemName item={item} />
                  <span className="hint">{passWords(reason)}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </>
  );
}

function SnipeRow({ idea }: { idea: SnipeIdea }) {
  return (
    <IdeaRow idea={idea} priceLabel="Listed at" why={snipeWhy(idea)} href={`${CSFLOAT_ORIGIN}/item/${encodeURIComponent(idea.listingId)}`} action="Open listing"
      sub={idea.floatValue === undefined ? undefined : `Float ${formatFloat(idea.floatValue)}`} />
  );
}

function OrderRow({ idea }: { idea: OrderIdea }) {
  const search = new URLSearchParams({ market_hash_name: idea.name, sort_by: 'lowest_price', type: 'buy_now' });
  return (
    <IdeaRow idea={idea} priceLabel="Offer" why={orderWhy(idea)} href={`${CSFLOAT_ORIGIN}/search?${search}`} action="Open on CSFloat"
      sub={idea.capCents > idea.priceCents ? `Up to ${formatMoney(centsToDollars(idea.capCents))}` : 'No higher'} />
  );
}

interface IdeaRowProps {
  idea: OrderIdea | SnipeIdea;
  priceLabel: string;
  sub?: string;
  why: string;
  href: string;
  action: string;
}

function IdeaRow({ idea, priceLabel, sub, why, href, action }: IdeaRowProps) {
  const { label, hint } = STRENGTH[idea.strength];
  const warnings = cautions(idea);
  const net = centsToDollars(idea.netCents);
  return (
    <article className="bn-idea">
      <span className="tile" style={{ '--r': rarityColor(idea.item) ?? 'var(--rule)' } as CSSProperties} aria-hidden="true">
        <SteamImage iconUrl={idea.item.iconUrl} width={128} height={96} />
      </span>
      <h3><ItemTitle item={idea.item} /> <span className={`bn-strength ${idea.strength}`} title={hint}>{label}</span></h3>
      <dl className="bn-figures">
        <div><dt>{priceLabel}</dt><dd className="bn-price">{formatMoney(centsToDollars(idea.priceCents))}</dd><dd className="bn-sub">{sub}</dd></div>
        <div><dt>Sells for</dt><dd>{formatMoney(centsToDollars(idea.resaleCents))}</dd><dd className="bn-sub">before the fee</dd></div>
        <div><dt>You'd keep</dt><dd className={signClass(net)}>{formatSignedMoney(net)}</dd><dd className="bn-sub">{formatPercent(idea.roi * 100)}</dd></div>
      </dl>
      <div className="bn-why">
        <p>{why}</p>
        {warnings.length > 0 && <p className="bn-caution">{warnings.join(' ')}</p>}
        <a className="market-link" href={href} target="_blank" rel="noreferrer" aria-label={`${action}: ${idea.name} (opens in a new tab)`}>{action} <span aria-hidden="true">↗</span></a>
      </div>
    </article>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {hint && <p className="note">{hint}</p>}
      {children}
    </section>
  );
}

function ItemTitle({ item }: { item: Item }) {
  const title = itemTitle(item);
  return <>{title.name}{title.detail && <> <span className="wear">{title.detail}</span></>}</>;
}

function ItemName({ item }: { item: Item }) {
  return (
    <span className="itm">
      <span className="rar" style={{ '--r': rarityColor(item) ?? 'var(--rule)' } as CSSProperties} aria-hidden="true" />
      <span className="nm"><ItemTitle item={item} /></span>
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
