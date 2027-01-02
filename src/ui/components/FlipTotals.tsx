import { formatPercent, formatSignedMoney, plural } from '../format';
import { WinBar } from './charts';
import { Glyph } from './Glyph';
import { RollingNumber } from './RollingNumber';
import { signClass } from './shared';

interface Props {
  net: number;
  percent?: number;
  wins: number;
  flips: number;
  heldDays?: number;
  perDay?: number;
  /** Counts up to the figures, and says the win rate. For the extension's wide header. */
  rolling?: boolean;
}

/** What a set of flips made, how much that is on what they cost, and how many won. */
export function FlipTotals({ net, percent, wins, flips, heldDays, perDay, rolling = false }: Props) {
  return (
    <>
      <p className="big-line">
        <b className={`num big ${signClass(net)}`}>{rolling ? <RollingNumber value={net} text={formatSignedMoney(net)} zero="+$0.00" /> : formatSignedMoney(net)}</b>
        {percent !== undefined && <span className={`num ${signClass(net)}`}>{formatPercent(percent)}<span className="sr"> on what they cost</span></span>}
        {heldDays !== undefined && <span className="held-days" title="Usually held: half the flips sold sooner, half later"><Glyph name="clock" /><span aria-hidden="true">{heldDays}d</span><span className="sr">usually held {plural(heldDays, 'day')}</span></span>}
        {perDay !== undefined && <span className={`num ${signClass(perDay)}`} title="Return per day held, weighted by cost">{formatPercent(perDay)}/d</span>}
      </p>
      <p className="sr">{plural(flips, 'flip')}, {wins} made money</p>
      <WinBar wins={wins} total={flips} rate={rolling} />
    </>
  );
}
