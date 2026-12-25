import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Chrome's rule: the start of the key's SHA-256, with a to p for the hex digits. */
function extensionId(key: string): string {
  const hash = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex');
  return [...hash.slice(0, 32)].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join('');
}

it('keeps the ID the journal is stored under', () => {
  const { key } = JSON.parse(readFileSync('manifest.json', 'utf8')) as { key: string };
  // A different ID opens an empty journal for everyone who loaded the extension unpacked.
  expect(extensionId(key)).toBe('jkjpfapbdnaijncbaedkliijhlbimjjj');
});
