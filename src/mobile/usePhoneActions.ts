/** Moving, pairing and pricing items: the same steps as the extension's, for the phone's screens. */
import { useState } from 'react';
import { addRule, moveTrades, releaseManualMatch, type Journal } from '../app/actions';
import { errorText } from '../app/sync';
import { HOLDS_ID, OTHER_ID } from '../domain/folders';
import { itemKind, KIND_PLURAL } from '../domain/itemKinds';
import type { SheetRow } from '../domain/listFilters';
import { itemTitle } from '../ui/components/shared';
import type { MenuTarget } from '../ui/components/MoveMenu';
import { plural } from '../ui/format';
import { usePreference } from '../ui/usePreference';
import type { ToastMessage } from '../ui/useToast';
import { requestItemPrice } from './messages';

export const isHandPaired = (row: SheetRow) => row.match === 'manual' || row.match === 'tracker';

const called = (rows: SheetRow[]) => {
  const [first] = rows;
  return rows.length === 1 && first ? itemTitle(first.item, (first.sell ?? first.buy)?.source).name : plural(rows.length, 'item');
};

export function usePhoneActions(journal: Journal | undefined, refresh: () => Promise<void>, show: (toast: ToastMessage) => void, marketBusy: boolean) {
  const [priced, setPriced] = usePreference<string[]>('priced-flips', []);
  const [pricing, setPricing] = useState<string>();

  const attempt = async (work: () => Promise<unknown>): Promise<boolean> => {
    try {
      await work();
      return true;
    } catch (cause) {
      show({ text: errorText(cause) });
      return false;
    } finally {
      await refresh();
    }
  };

  const ruleOffer = (moved: SheetRow[], target: MenuTarget) => {
    const kinds = new Set(moved.map((row) => itemKind(row.item)));
    const [kind] = kinds;
    const folderId = target.id;
    if (!folderId || folderId === OTHER_ID || kinds.size !== 1 || !kind || kind === 'other') return undefined;
    if (journal?.settings.rules.some((rule) => rule.kind === kind && rule.folderId === folderId)) return undefined;
    const kindName = KIND_PLURAL[kind].toLowerCase();
    return {
      label: `Always put ${kindName} in ${target.name}`,
      run: () => void attempt(() => addRule(kind, folderId)).then((saved) => {
        if (saved) show({ text: `Rule saved. New ${kindName} you buy will go to ${target.name}.` });
      }),
    };
  };

  const move = async (rows: SheetRow[], target: MenuTarget) => {
    if (rows.length === 0 || !(await attempt(() => moveTrades(rows.flatMap((row) => row.tradeIds), target.id)))) return;
    show({ text: `Moved ${called(rows)} to ${target.name}.`, action: ruleOffer(rows, target) });
  };

  const moveSoldToFlips = async (rows: SheetRow[]) => {
    const tradeIds = rows.flatMap((row) => row.tradeIds);
    if (!(await attempt(() => moveTrades(tradeIds, null)))) return;
    show({
      text: `Moved ${called(rows)} to Flips.`,
      action: {
        label: 'Undo',
        run: () => void attempt(() => moveTrades(tradeIds, HOLDS_ID)).then((back) => {
          if (back) show({ text: `Moved ${called(rows)} back to Holds.` });
        }),
      },
    });
  };

  const unpair = async (rows: SheetRow[]) => {
    const paired = rows.filter(isHandPaired);
    if (!(await attempt(() => Promise.all(paired.map((row) => releaseManualMatch(row.sell!.id)))))) return;
    show({ text: `Unpaired ${plural(paired.length, 'sale')}. flipbook will match ${paired.length === 1 ? 'it' : 'them'} again.` });
  };

  // One price request at a time: a single item, the holds, or a sync (which can price) never overlap.
  const price = async (row: SheetRow) => {
    if (marketBusy || pricing !== undefined) return;
    setPricing(row.key);
    const done = await attempt(() => requestItemPrice(row.item));
    if (done && !priced.includes(row.key)) setPriced([...priced, row.key]);
    setPricing(undefined);
  };

  return { move, moveSoldToFlips, unpair, price, pricing, priced };
}
