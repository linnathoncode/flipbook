/** The phone's icons. The ones for what happened to an item mean the same thing on every screen. */
const glyphs = {
  today: <path d="M9 6h11M9 12h11M9 18h7M4.500 6h.01M4.500 12h.01M4.500 18h.01" />,
  items: <path d="m4 8 8-4 8 4v8l-8 4-8-4zm0 0 8 4 8-4m-8 4v8" />,
  profit: <path d="M4 20h16M7 16v-5m5 5V5m5 11V9" />,
  back: <path d="m15 5-7 7 7 7" />,
  out: <path d="M8 16 17 7M9 7h8v8" />,
  move: <path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm6 6h5m0 0-2-2m2 2-2 2" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12 5 5 9-10" />,
  next: <path d="m9 5 7 7-7 7" />,
  to: <path d="M5 12h14m-5-5 5 5-5 5" />,
  sync: <path d="M19 8a8 8 0 0 0-14-1m0-3v3.500h3.500M5 16a8 8 0 0 0 14 1m0 3v-3.500h-3.500" />,
  clock: <path d="M12 7v5l3 2M12 3.500a8.500 8.500 0 1 1 0 17 8.500 8.500 0 0 1 0-17" />,
  bought: <path d="M6 8h12l1 12H5zm3 0V7a3 3 0 0 1 6 0v1" />,
  sold: <path d="M12 3.500a8.500 8.500 0 1 1 0 17 8.500 8.500 0 0 1 0-17m2.500 6c-.4-1-1.300-1.500-2.500-1.500-1.500 0-2.500.8-2.500 2s1 1.700 2.500 2 2.500.8 2.500 2-1 2-2.500 2c-1.200 0-2.100-.5-2.500-1.500M12 6.500V8m0 8v1.500" />,
  listed: <path d="M4 5v7l8 8 8-8-8-8H5a1 1 0 0 0-1 1m4.500 3.500h.01" />,
  locked: <path d="M8 11V8a4 4 0 0 1 8 0v3M6 11h12v9H6z" />,
  ready: <path d="M8 11V8a4 4 0 0 1 7.500-2M6 11h12v9H6z" />,
  holds: <path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />,
  order: <path d="M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16m0-2v5m0 10v5M2 12h5m10 0h5" />,
} as const;

export type GlyphName = keyof typeof glyphs;

export function Glyph({ name }: { name: GlyphName }) {
  return <svg className="glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{glyphs[name]}</svg>;
}
