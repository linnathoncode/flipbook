import type { SheetRow } from '../../domain/listFilters';
import { itemStory, moneyParts } from '../itemWords';
import { LockRing, MoneyBar } from './charts';
import { Glyph } from './Glyph';

/** What happened to an item in order, from the buy to the sale or to what it would make, and where the money of that sale goes. */
export function ItemStory({ row, now }: { row: SheetRow; now: Date }) {
  const parts = moneyParts(row);
  return (
    <>
      <ol className="story">
        {itemStory(row, now).map((step) => (
          <li key={step.label} data-ahead={step.ahead || undefined} data-tone={step.tone}>
            {step.share === undefined ? <Glyph name={step.icon} /> : <LockRing share={step.share} />}
            <span className="story-words"><b>{step.label}</b>{step.detail && <span>{step.detail}</span>}</span>
            {step.value && <span className={`num story-value ${step.tone ?? ''}`}>{step.value}{step.note && <small>{step.note}</small>}</span>}
          </li>
        ))}
      </ol>
      {parts && <MoneyBar parts={parts} />}
    </>
  );
}
