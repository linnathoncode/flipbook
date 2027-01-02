/** Small pictures that say what a sentence would. Each is hidden from screen readers, so whoever uses one gives them words. */
import type { CSSProperties } from 'react';
import type { StripBar } from '../../domain/today';
import { signClass } from './shared';
import { formatMoney } from '../format';
import { phoneDate, type MoneyPart } from '../itemWords';
import { Glyph, type GlyphName } from './Glyph';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
export const weekdayLetter = (date: Date) => WEEKDAYS[date.getDay()]!;

/** Profit by day. What the figure above it counts is bright, the rest is dim. */
export function ProfitStrip({ bars, now }: { bars: StripBar[]; now: Date }) {
  const top = Math.max(0, ...bars.map(({ net }) => net));
  const bottom = Math.max(0, ...bars.map(({ net }) => -net));
  const span = top + bottom || 1;
  const week = bars.length === 7;
  return (
    <div className="strip" data-week={week || undefined} aria-hidden="true">
      <div className="strip-bars" style={{ '--zero': top / span } as CSSProperties}>
        {bars.map(({ start, net, fresh }) => (
          <span key={start.getTime()}>
            {Math.round(net * 100) !== 0 && (
              <i className={signClass(net)} style={{ '--size': Math.abs(net) / span, '--fresh': fresh === 0 ? 0 : Math.min(1, Math.max(0, fresh / net) || 1) } as CSSProperties} />
            )}
          </span>
        ))}
      </div>
      <div className="strip-days">
        {week ? bars.map(({ start }, i) => <span key={start.getTime()} data-now={i === 6 || undefined}>{weekdayLetter(start)}</span>)
          : <><span>{phoneDate(bars[0]!.start, now)}</span><span>{phoneDate(now, now)}</span></>}
      </div>
    </div>
  );
}

/** A lock whose ring fills up as the hold runs out. */
export function LockRing({ share }: { share: number }) {
  return (
    <svg className="lock-ring" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="10" pathLength="100" />
      <circle cx="12" cy="12" r="10" pathLength="100" className="done" strokeDasharray={`${Math.max(4, share * 100)} 100`} />
      <path d="M9.500 11V9.500a2.500 2.500 0 0 1 5 0V11M8.500 11h7v5h-7z" />
    </svg>
  );
}

export interface SplitPart {
  size: number;
  /** Names the color. */
  tone: string;
}

/** One bar cut in proportion. */
export function Split({ parts }: { parts: SplitPart[] }) {
  return (
    <span className="split" aria-hidden="true">
      {parts.filter(({ size }) => size > 0).map(({ size, tone }) => <i key={tone} className={tone} style={{ flexGrow: size }} />)}
    </span>
  );
}

/** Flips that made money against those that didn't. */
export function WinBar({ wins, total, rate = false }: { wins: number; total: number; rate?: boolean }) {
  const losses = total - wins;
  return (
    <div className="win-bar" aria-hidden="true" title={`${wins} of ${total} flips made money`}>
      <span className="num pos">{wins}</span>
      <Split parts={[{ size: wins, tone: 'pos' }, { size: losses, tone: 'neg' }]} />
      <span className="num neg">{losses}</span>
      {rate && total > 0 && <span className="num">{Math.round((wins / total) * 100)}%</span>}
    </div>
  );
}

/** What a sale's price is made of, to scale. */
export function MoneyBar({ parts }: { parts: MoneyPart[] }) {
  return (
    <div className="money-bar">
      <Split parts={parts.map(({ amount, tone }) => ({ size: amount, tone }))} />
      <div>
        {parts.map(({ label, amount, tone }) => <span key={label}><i className={tone} aria-hidden="true" />{label} <b className="num">{formatMoney(amount)}</b></span>)}
      </div>
    </div>
  );
}

/** An icon with a number, like 2 sold. */
export function Tally({ icon, count, label, tone }: { icon: GlyphName; count: number; label: string; tone?: string }) {
  if (count === 0) return null;
  return <span className={tone ? `tally ${tone}` : 'tally'}><Glyph name={icon} /><span aria-hidden="true">{count}</span><span className="sr">{count} {label}</span></span>;
}
