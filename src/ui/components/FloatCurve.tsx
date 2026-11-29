/** Float-price scatter curve shown inside trade details, fetched lazily on open and cached in IndexedDB. */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { requestFloatCurve } from '../../app/messages';
import { buildFloatCurve, needsFloatCurveFetch, type FloatCurveData } from '../../domain/floatCurve';
import type { PriceQuote } from '../../domain/prices';
import { centsToDollars } from '../../domain/profit';
import type { Item } from '../../domain/types';
import { formatMoney } from '../format';
import { Signal } from './Signal';

const OPEN_DEBOUNCE_MS = 250;

type LoadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'no-tab' }
  | { kind: 'paused' }
  | { kind: 'failed' };

export function FloatCurve({
  item,
  quote,
  open,
  onLoaded,
}: {
  item: Item;
  quote?: PriceQuote;
  open: boolean;
  onLoaded?: (quote: PriceQuote) => void;
}) {
  const [localQuote, setLocalQuote] = useState<PriceQuote | undefined>(quote);
  const [state, setState] = useState<LoadState>({ kind: 'idle' });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    setLocalQuote(quote);
  }, [quote]);

  const activeQuote = localQuote ?? quote;
  const curve = useMemo(() => buildFloatCurve(item, activeQuote), [item, activeQuote]);

  const load = useCallback(async (openTabIfNeeded: boolean, force = false) => {
    setState({ kind: 'loading' });
    try {
      const outcome = await requestFloatCurve(item, { openTabIfNeeded, force });
      if (!mounted.current) return;
      if (outcome.status === 'ok') {
        setLocalQuote(outcome.quote);
        setState({ kind: 'idle' });
        onLoaded?.(outcome.quote);
      } else {
        setState({ kind: outcome.status });
      }
    } catch {
      if (mounted.current) setState({ kind: 'failed' });
    }
  }, [item, onLoaded]);

  useEffect(() => {
    if (!open || item.floatValue === undefined) return;
    if (!needsFloatCurveFetch(item, activeQuote, new Date())) return;
    const timer = setTimeout(() => { void load(false); }, OPEN_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [open, item, activeQuote, load]);

  if (item.floatValue === undefined) return null;
  if (!open && !curve) return null;

  return (
    <div className="float-curve">
      <div className="float-curve-top">
        <span className="float-curve-label">
          {curve ? curve.shapeNote : 'Float-price curve'}
        </span>
        {curve && (
          <span className="float-curve-legend">
            <span><span className="fc-dot" />Listings</span>
            <span><span className="fc-dot mine" />Your float (est.)</span>
            {curve.bracket && <span><span className="fc-hatch" />Peer range</span>}
            {curve.cutoff && <span><span className="fc-dot cutoff" />Trade-up cutoff</span>}
          </span>
        )}
      </div>

      {state.kind === 'loading' && !curve ? (
        <div className="float-curve-empty" role="status">
          <Signal />
          <span>Loading float curve</span>
        </div>
      ) : curve ? (
        <CurveSvg item={item} curve={curve} quote={activeQuote} refreshing={state.kind === 'loading'} />
      ) : (
        <div className="float-curve-empty">
          {state.kind === 'paused' ? (
            <span>CSFloat paused price lookups.</span>
          ) : state.kind === 'no-tab' ? (
            <button type="button" className="link" onClick={() => void load(true)}>
              Open CSFloat to load float curve
            </button>
          ) : (
            <button type="button" className="link" onClick={() => void load(true, true)}>
              Load float curve
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function CurveSvg({
  item,
  curve,
  quote,
  refreshing,
}: {
  item: Item;
  curve: FloatCurveData;
  quote?: PriceQuote;
  refreshing: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const stageRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ text: string; x: number; y: number }>();

  const W = 660;
  const H = 160;
  const padL = 52;
  const padR = 24;
  const padT = 22;
  const padB = 24;
  const innerX = 8;
  const pw = W - padL - padR - innerX * 2;
  const ph = H - padT - padB;
  const baselineY = padT + ph;

  const [x0, x1] = curve.tierRange;
  const myPriceCents = curve.peerPriceCents ?? quote?.priceCents ?? curve.floorLine[0]?.[1] ?? curve.points[0]?.[1] ?? 0;
  const myPrice = centsToDollars(myPriceCents);
  const myFloat = item.floatValue ?? x0;

  // Scale Y-axis strictly to the clean floor envelope + your item, ignoring stickered/overpriced outliers.
  const scalePoints = curve.floorLine.length > 0 ? curve.floorLine : curve.points;
  const prices = scalePoints.map(([, cents]) => centsToDollars(cents)).concat([myPrice]);
  const lo = Math.min(...prices);
  const hi = Math.max(...prices);
  const pad = Math.max((hi - lo) * 0.18, lo * 0.08, 0.25);
  const y0 = Math.max(0, lo - pad);
  const y1 = hi + pad;

  const sx = (f: number) => padL + innerX + (Math.min(x1, Math.max(x0, f)) - x0) / (x1 - x0) * pw;
  const sy = (p: number) => padT + ph - ((p - y0) / (y1 - y0)) * ph;

  const coords: [number, number][] = curve.floorLine.map(([fl, cents]) => [sx(fl), sy(centsToDollars(cents))]);
  const lineD = smoothPath(coords);
  const areaD = coords.length > 0
    ? `${lineD} L${coords[coords.length - 1][0].toFixed(1)},${baselineY} L${coords[0][0].toFixed(1)},${baselineY} Z`
    : '';

  // Only plot raw scatter dots that sit inside the clean Y scale (drops $160 stickered outliers).
  const visiblePoints = curve.points.filter(([, cents]) => centsToDollars(cents) <= y1);

  const mx = sx(myFloat);
  const my = sy(myPrice);

  const fillId = `fc-fill-${uid}`;
  const hatchId = `fc-hatch-${uid}`;
  const clipId = `fc-clip-${uid}`;

  const bracketRect = curve.bracket
    ? (() => {
      const bx1 = sx(curve.bracket.min ?? x0);
      const bx2 = sx(curve.bracket.max ?? x1);
      const bw = Math.max(12, bx2 - bx1);
      const isRight = curve.bracket.side === 'high';
      const rx = isRight ? bx2 - bw : bx1;
      return { rx, bw, lblX: isRight ? bx2 : rx, anchor: isRight ? 'end' as const : 'start' as const, label: `peers ${curve.bracket.label}` };
    })()
    : undefined;

  const showTip = (text: string, event: React.MouseEvent<SVGCircleElement>) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = Math.min(rect.width - 140, Math.max(6, event.clientX - rect.left + 10));
    const y = Math.max(2, event.clientY - rect.top - 26);
    setHover({ text, x, y });
  };

  const yTicks = [y0, (y0 + y1) / 2, y1];
  const xTicks = [x0, (x0 + x1) / 2, x1];

  return (
    <div className="float-curve-stage" ref={stageRef}>
      <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={curve.shapeNote}>
        <defs>
          <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--muted)" stopOpacity="0.12" />
            <stop offset="100%" stopColor="var(--muted)" stopOpacity="0" />
          </linearGradient>
          <pattern id={hatchId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--muted)" strokeWidth="1.2" strokeOpacity="0.36" />
          </pattern>
          <clipPath id={clipId}>
            <path d={areaD} />
          </clipPath>
        </defs>

        {yTicks.map((val, idx) => {
          const y = sy(val);
          return (
            <g key={idx}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--rule)" strokeWidth="1" />
              <text x={padL - 8} y={y + 3} textAnchor="end" fill="var(--muted)" fontSize="10" fontFamily="var(--font-num)">
                {val < 10 ? `$${val.toFixed(2)}` : `$${Math.round(val)}`}
              </text>
            </g>
          );
        })}

        {areaD && <path d={areaD} fill={`url(#${fillId})`} />}

        {bracketRect && (
          <g>
            <rect x={bracketRect.rx} y={padT} width={bracketRect.bw} height={ph} fill={`url(#${hatchId})`} clipPath={`url(#${clipId})`} />
            <text x={bracketRect.lblX} y={padT - 7} textAnchor={bracketRect.anchor} fill="var(--muted)" fontSize="10" fontFamily="var(--font-num)">
              {bracketRect.label}
            </text>
          </g>
        )}

        {curve.cutoff && (
          <g>
            <line
              x1={sx(curve.cutoff.maxFloat)}
              y1={padT}
              x2={sx(curve.cutoff.maxFloat)}
              y2={baselineY}
              stroke="var(--signal)"
              strokeWidth="1"
              strokeDasharray="3 3"
              opacity="0.85"
            />
            <text
              x={sx(curve.cutoff.maxFloat) + 6}
              y={padT - 7}
              fill="var(--signal)"
              fontSize="10"
              fontFamily="var(--font-num)"
            >
              {`${curve.cutoff.targetWear} cutoff · ${curve.cutoff.maxFloat.toFixed(3)}`}
            </text>
          </g>
        )}

        {lineD && <path d={lineD} fill="none" stroke="var(--muted)" strokeOpacity="0.65" strokeWidth="1.5" />}

        <line x1={mx} y1={my} x2={mx} y2={baselineY} stroke="var(--accent)" strokeWidth="1" strokeDasharray="2 2" opacity="0.55" />

        {visiblePoints.map(([fl, cents], idx) => {
          const cx = sx(fl);
          const cy = sy(centsToDollars(cents));
          if (Math.hypot(cx - mx, cy - my) < 8) return null;
          const label = `${fl.toFixed(4)} · ${formatMoney(centsToDollars(cents))}`;
          return (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r="2"
              fill="var(--muted)"
              opacity="0.55"
              style={{ cursor: 'pointer' }}
              onMouseEnter={(e) => showTip(label, e)}
              onMouseMove={(e) => showTip(label, e)}
              onMouseLeave={() => setHover(undefined)}
            />
          );
        })}

        <circle
          cx={mx}
          cy={my}
          r="4.2"
          fill="var(--accent)"
          stroke="var(--bg)"
          strokeWidth="2"
          style={{ cursor: 'pointer' }}
          onMouseEnter={(e) => showTip(`Your float · ${myFloat.toFixed(4)} · est. ${formatMoney(myPrice)}`, e)}
          onMouseMove={(e) => showTip(`Your float · ${myFloat.toFixed(4)} · est. ${formatMoney(myPrice)}`, e)}
          onMouseLeave={() => setHover(undefined)}
        />

        {xTicks.map((t, idx) => (
          <text
            key={idx}
            x={sx(t)}
            y={H - 5}
            textAnchor={idx === 0 ? 'start' : idx === 2 ? 'end' : 'middle'}
            fill="var(--muted)"
            fontSize="10"
            fontFamily="var(--font-num)"
          >
            {t.toFixed(2)}
          </text>
        ))}
      </svg>

      {hover && (
        <div className="float-curve-tip" style={{ left: hover.x, top: hover.y }}>
          {hover.text}
        </div>
      )}

      {refreshing && (
        <span className="float-curve-refresh" aria-label="Refreshing float curve">
          <Signal compact />
        </span>
      )}
    </div>
  );
}

function smoothPath(coords: readonly [number, number][]): string {
  if (coords.length < 2) return '';
  let d = `M${coords[0][0].toFixed(1)},${coords[0][1].toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const [x0, y0] = coords[i];
    const [x1, y1] = coords[i + 1];
    const mx = ((x0 + x1) / 2).toFixed(1);
    d += ` C${mx},${y0.toFixed(1)} ${mx},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}
