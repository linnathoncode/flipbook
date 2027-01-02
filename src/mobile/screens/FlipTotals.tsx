import { signClass } from '../../ui/components/shared';
import { formatPercent, formatSignedMoney, plural } from '../../ui/format';
import { WinBar } from './charts';
import { Glyph } from './Glyph';

/** What a set of flips made, how much that is on what they cost, and how many won. */
export function FlipTotals({ net, percent, wins, flips, heldDays }: { net: number; percent?: number; wins: number; flips: number; heldDays?: number }) {
  return (
    <>
      <p className="big-line">
        <b className={`n big ${signClass(net)}`}>{formatSignedMoney(net)}</b>
        {percent !== undefined && <span className={`n ${signClass(net)}`}>{formatPercent(percent)}<span className="sr"> on what they cost</span></span>}
        {heldDays !== undefined && <span className="held-days"><Glyph name="clock" /><span aria-hidden="true">{heldDays}d</span><span className="sr">usually held {plural(heldDays, 'day')}</span></span>}
      </p>
      <p className="sr">{plural(flips, 'flip')}, {wins} made money</p>
      <WinBar wins={wins} total={flips} />
    </>
  );
}
