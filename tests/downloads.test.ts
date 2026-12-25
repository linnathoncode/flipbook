import { downloadsFolder } from '../src/background/downloads';

type Item = { id: number; filename: string; state: string; exists: boolean; byExtensionId?: string; error?: string };

let items: Map<number, Item>;
let deleted: number[];
let outcome: Partial<Item>;
let requested: { filename: string; conflictAction: string; url: string }[];

beforeEach(() => {
  items = new Map();
  deleted = [];
  requested = [];
  outcome = { state: 'complete' };
  vi.stubGlobal('chrome', {
    runtime: { id: 'us', sendMessage: async () => 'blob:chrome-extension://us/1' },
    offscreen: { Reason: { BLOBS: 'BLOBS' }, createDocument: async () => undefined, closeDocument: async () => undefined },
    downloads: {
      download: async (options: (typeof requested)[number]) => {
        requested.push(options);
        items.set(1, { id: 1, filename: `C:\\Downloads\\${options.filename}`, exists: true, byExtensionId: 'us', state: 'in_progress', ...outcome });
        return 1;
      },
      search: async ({ id }: { id: number }) => [items.get(id)].filter(Boolean),
      removeFile: async (id: number) => void deleted.push(id),
      erase: async ({ id }: { id: number }) => void items.delete(id),
      cancel: async () => undefined,
      onChanged: { addListener: () => undefined, removeListener: () => undefined },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it('saves without overwriting, and deletes that same file later', async () => {
  const file = await downloadsFolder.save('a.json', '{}');
  expect(requested).toMatchObject([{ filename: 'flipbook backups/a.json', conflictAction: 'uniquify' }]);
  expect(file).toEqual({ ref: '1', name: 'C:\\Downloads\\flipbook backups/a.json' });
  await downloadsFolder.remove(file);
  expect(deleted).toEqual([1]);
});

it('fails when the download does', async () => {
  outcome = { state: 'interrupted', error: 'USER_CANCELED' };
  await expect(downloadsFolder.save('a.json', '{}')).rejects.toThrow('cancelled');
});

it('never deletes a download it did not make', async () => {
  const base = { id: 7, state: 'complete', exists: true };
  items.set(7, { ...base, filename: 'photo.png', byExtensionId: 'us' });
  await downloadsFolder.remove({ ref: '7', name: 'a.json' });
  items.set(7, { ...base, filename: 'a.json' });
  await downloadsFolder.remove({ ref: '7', name: 'a.json' });
  await downloadsFolder.remove({ ref: '8', name: 'a.json' });
  expect(deleted).toEqual([]);
  expect(items.size).toBe(1);
});
