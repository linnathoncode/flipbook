import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

/** The extension talks to its background worker through app/messages; the phone build swaps that out. */
function mobileMessages(): Plugin {
  return {
    name: 'flipbook-mobile-messages',
    enforce: 'pre',
    resolveId(source) {
      return /(^|\/)app\/messages$/.test(source) ? path('./src/mobile/messages.ts') : null;
    },
  };
}

export default defineConfig({
  root: 'mobile',
  publicDir: path('./public'),
  plugins: [mobileMessages(), react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  css: { postcss: {} },
  build: { outDir: path('./dist-mobile'), emptyOutDir: true },
});
