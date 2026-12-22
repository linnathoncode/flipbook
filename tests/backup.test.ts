import { describe, expect, it } from 'vitest';
import { BACKUP_FORMAT, BACKUP_VERSION, mergeRules, parseBackup, pricesToAdd, tradesToAdd } from '../src/domain/backup';
import { skin, trade } from './builders';

const backup = {
  format: BACKUP_FORMAT, version: BACKUP_VERSION, exportedAt: '2026-01-01T00:00:00Z', feeRate: 0.02,
  orphansToOther: true, rules: [], trades: [trade('buy', skin(), '2026-01-01T00:00:00Z')], lockedMatches: [], folders: [], placements: [],
};

describe('backup file', () => {
  it('reads back what was written', () => {
    expect(parseBackup(JSON.stringify(backup)).trades).toHaveLength(1);
  });

  it('refuses other files, other versions and damaged ones', () => {
    expect(() => parseBackup('nonsense')).toThrow('not a flipbook backup');
    expect(() => parseBackup('{"trades":[]}')).toThrow('not a flipbook backup');
    expect(() => parseBackup(JSON.stringify({ ...backup, version: 2 }))).toThrow('different flipbook version');
    expect(() => parseBackup(JSON.stringify({ ...backup, trades: [{ id: 'x' }] }))).toThrow('incomplete or damaged');
  });

  it('adds only the trades this device lacks', () => {
    const [have] = backup.trades;
    const extra = trade('sell', skin(), '2026-01-02T00:00:00Z');
    expect(tradesToAdd([have!], [have!, extra])).toEqual([extra]);
  });

  it('takes a price only when it is newer', () => {
    const at = (name: string, day: number) => ({ name, fetchedAt: `2026-01-0${day}T00:00:00Z` });
    const have = new Map([['a', at('a', 3)], ['b', at('b', 1)]]);
    expect(pricesToAdd(have, [at('a', 2), at('b', 2), at('c', 1)]).map((quote) => quote.name)).toEqual(['b', 'c']);
  });

  it('lets the backup decide where a kind of item goes, and keeps other rules', () => {
    const rule = (kind: 'knife' | 'gloves', folderId: string) => ({ kind, folderId, since: '2026-01-01' });
    expect(mergeRules([rule('knife', 'a'), rule('gloves', 'b')], [rule('knife', 'c')])).toEqual([rule('gloves', 'b'), rule('knife', 'c')]);
  });
});
