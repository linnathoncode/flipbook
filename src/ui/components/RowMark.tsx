import type { Mark } from '../itemWords';
import { LockRing } from './charts';
import { Glyph } from './Glyph';

/** Where the item stands, drawn. Whoever uses it says the same in words, in a label or a title. */
export function RowMark({ mark, share = 1, title }: {
  mark: Mark;
  /** How long it's been held, against the longest hold in the list. */
  share?: number;
  title?: string;
}) {
  switch (mark.kind) {
    case 'locked':
    case 'clears': return <span title={title} className="mark notice"><LockRing share={mark.share} />{mark.text}</span>;
    case 'ready': return <span title={title} className="mark strong"><Glyph name="ready" /></span>;
    case 'listed': return <span title={title} className="mark"><Glyph name="listed" />{mark.text}</span>;
    case 'auction': return <span title={title} className="mark"><Glyph name="listed" />auction {mark.text}</span>;
    case 'pending': return <span title={title} className="mark notice"><Glyph name="clock" />{mark.text}</span>;
    case 'held': return <span title={title} className="mark held"><i><i style={{ width: `${Math.max(4, share * 100)}%` }} /></i>{mark.text}</span>;
    case 'trade': return <span title={title} className="mark num">{mark.from}<Glyph name="to" />{mark.to}</span>;
    case 'words': return <span className={mark.tone}>{mark.text}</span>;
  }
}
