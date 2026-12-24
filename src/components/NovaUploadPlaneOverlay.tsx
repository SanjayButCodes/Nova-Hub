import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Bell,
  Bluetooth,
  Calendar,
  CheckSquare,
  CloudSun,
  Flame,
  Radio,
  Timer,
  Wifi,
} from 'lucide-react';
import { createRandomNovaFlightPath } from '../utils/deskLogic';
import { NovaLogo } from './NovaLogo';

export interface NovaFlightChip {
  icon:
    | 'schedule'
    | 'tasks'
    | 'weather'
    | 'habits'
    | 'timer'
    | 'alarm'
    | 'wifi'
    | 'bluetooth'
    | 'hotspot';
  label: string;
}

export interface NovaFlightSummary {
  flightId: number;
  chips: NovaFlightChip[];
  origin?: { x: number; y: number };
}

interface NovaUploadPlaneOverlayProps {
  flight: NovaFlightSummary | null;
  disabled?: boolean;
  onArrive?: () => void;
}

function FlightChipIcon({ kind }: { kind: NovaFlightChip['icon'] }) {
  switch (kind) {
    case 'schedule':
      return <Calendar className="h-3 w-3 text-slate-700" />;
    case 'tasks':
      return <CheckSquare className="h-3 w-3 text-slate-700" />;
    case 'weather':
      return <CloudSun className="h-3 w-3 text-slate-700" />;
    case 'timer':
      return <Timer className="h-3 w-3 text-slate-700" />;
    case 'alarm':
      return <Bell className="h-3 w-3 text-slate-700" />;
    case 'wifi':
      return <Wifi className="h-3 w-3 text-slate-700" />;
    case 'bluetooth':
      return <Bluetooth className="h-3 w-3 text-blue-700" />;
    case 'hotspot':
      return <Radio className="h-3 w-3 text-amber-700" />;
    case 'habits':
    default:
      return <Flame className="h-3 w-3 text-slate-700" />;
  }
}

const SLIP_OFFSETS = [
  { dx: '-56px', dy: '-30px' },
  { dx: '56px', dy: '-24px' },
  { dx: '-50px', dy: '34px' },
  { dx: '50px', dy: '32px' },
];

function lerpAngleDeg(current: number, target: number, alpha: number): number {
  const diff = ((((target - current) % 360) + 540) % 360) - 180;
  return current + diff * alpha;
}

/**
 * Silky-smooth paper plane flight along a single continuous cubic Bezier curve
 * directly into the bottom Nova mascot with legs.
 */
export function NovaUploadPlaneOverlay({
  flight,
  disabled = false,
  onArrive,
}: NovaUploadPlaneOverlayProps) {
  const pathRef = useRef<SVGPathElement | null>(null);
  const maskPathRef = useRef<SVGPathElement | null>(null);
  const trailGroupRef = useRef<SVGGElement | null>(null);
  const planeRef = useRef<HTMLDivElement | null>(null);
  const onArriveRef = useRef(onArrive);
  onArriveRef.current = onArrive;

  const [geometryState, setGeometry] = useState<{
    flightId: number;
    vw: number;
    vh: number;
    startX: number;
    startY: number;
    d: string;
    maskId: string;
  } | null>(null);

  // Geometry of an earlier flight is never drawn for a newer one (no stale or half-drawn plane).
  const activeGeometry =
    flight && geometryState && geometryState.flightId === flight.flightId && !disabled
      ? geometryState
      : null;

  useLayoutEffect(() => {
    if (
      !flight ||
      disabled ||
      typeof window === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      setGeometry(null);
      return;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const targetNodes = Array.from(
      document.querySelectorAll<HTMLElement>('[data-nova-target]'),
    );
    const visibleTarget = targetNodes.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    const targetRect = visibleTarget?.getBoundingClientRect();

    const startX = flight.origin?.x ?? vw * 0.5;
    const startY = flight.origin?.y ?? vh * 0.42;
    const endX = targetRect
      ? targetRect.left + targetRect.width / 2
      : vw * 0.82;
    const endY = targetRect
      ? targetRect.top + targetRect.height / 2
      : vw >= 768
        ? 36
        : vh - 40;

    const { d } = createRandomNovaFlightPath({
      startX,
      startY,
      endX,
      endY,
      viewportWidth: vw,
      viewportHeight: vh,
    });

    setGeometry({
      flightId: flight.flightId,
      vw,
      vh,
      startX,
      startY,
      d,
      maskId: `nova-trail-mask-${flight.flightId}`,
    });
  }, [disabled, flight]);

  // A resize, rotation or backgrounded tab would leave the plane on a stale path: drop the flight.
  useEffect(() => {
    if (!activeGeometry) return;
    const abort = () => setGeometry(null);
    const onVisibility = () => {
      if (document.hidden) abort();
    };
    window.addEventListener('resize', abort);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('resize', abort);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [activeGeometry]);

  useEffect(() => {
    if (!flight || !activeGeometry) return;
    const geometry = activeGeometry;

    const pathEl = pathRef.current;
    const maskPathEl = maskPathRef.current;
    const trailGroupEl = trailGroupRef.current;
    const planeEl = planeRef.current;
    if (!pathEl || !planeEl) return;

    const totalLength = pathEl.getTotalLength();
    if (maskPathEl) {
      maskPathEl.style.strokeDasharray = `${totalLength}`;
      maskPathEl.style.strokeDashoffset = `${totalLength}`;
    }

    // Seed initial orientation cleanly along the curve tangent
    const initNext = pathEl.getPointAtLength(Math.min(totalLength, 10));
    const initStart = pathEl.getPointAtLength(0);
    let smoothedAngle =
      (Math.atan2(initNext.y - initStart.y, initNext.x - initStart.x) * 180) /
        Math.PI +
      18;

    const GATHER_MS = 460;
    const FLIGHT_MS = 2350;
    let rafId = 0;
    let arrivalFired = false;
    const startedAt = performance.now();

    const easeInOutCubic = (t: number) =>
      t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

    const tick = (now: number) => {
      const elapsed = now - startedAt;

      if (elapsed < GATHER_MS) {
        const p = elapsed / GATHER_MS;
        const easeP = 1 - Math.pow(1 - p, 2);
        planeEl.style.opacity = `${(easeP * 0.65).toFixed(3)}`;
        planeEl.style.transform = `translate3d(${geometry.startX.toFixed(1)}px, ${geometry.startY.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${smoothedAngle.toFixed(1)}deg) scale(${(0.45 + easeP * 0.39).toFixed(3)})`;
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const rawProgress = Math.min(1, (elapsed - GATHER_MS) / FLIGHT_MS);
      const eased = easeInOutCubic(rawProgress);
      const dist = eased * totalLength;
      const pt = pathEl.getPointAtLength(dist);
      const lookAhead = pathEl.getPointAtLength(Math.min(totalLength, dist + 10));
      const lookBehind = pathEl.getPointAtLength(Math.max(0, dist - 10));
      const dx = lookAhead.x - lookBehind.x;
      const dy = lookAhead.y - lookBehind.y;
      const targetAngle = (Math.atan2(dy, dx) * 180) / Math.PI + 18;
      smoothedAngle = lerpAngleDeg(smoothedAngle, targetAngle, 0.18);

      // Continuous smooth scale envelope across the full arc
      const scale =
        0.84 + Math.sin(rawProgress * Math.PI) * 0.18 - rawProgress * 0.34;

      // Stay crisp along the entire trajectory until tucking into the bottom Nova mascot
      let opacity = 0.94;
      if (rawProgress < 0.08) {
        opacity = 0.65 + (rawProgress / 0.08) * 0.29;
      } else if (rawProgress > 0.91) {
        opacity = Math.max(0, 0.94 * (1 - (rawProgress - 0.91) / 0.09));
      }

      planeEl.style.opacity = opacity.toFixed(3);
      planeEl.style.transform = `translate3d(${pt.x.toFixed(2)}px, ${pt.y.toFixed(2)}px, 0) translate(-50%, -50%) rotate(${smoothedAngle.toFixed(2)}deg) scale(${scale.toFixed(3)})`;

      if (maskPathEl && trailGroupEl) {
        maskPathEl.style.strokeDashoffset = `${Math.max(0, totalLength * (1 - eased)).toFixed(1)}`;
        const trailOpacity =
          rawProgress < 0.78
            ? 0.44
            : Math.max(0, 0.44 * (1 - (rawProgress - 0.78) / 0.22));
        trailGroupEl.style.opacity = trailOpacity.toFixed(3);
      }

      if (rawProgress >= 0.93 && !arrivalFired) {
        arrivalFired = true;
        onArriveRef.current?.();
      }

      if (rawProgress < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [flight, activeGeometry]);

  if (!flight || !activeGeometry) return null;
  const geometry = activeGeometry;

  return (
    <div
      key={flight.flightId}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 overflow-hidden"
    >
      {/* Subtle information slips gathering into fold point */}
      <div
        className="absolute"
        style={{ left: geometry.startX, top: geometry.startY }}
      >
        {flight.chips.slice(0, 4).map((chip, idx) => {
          const offset = SLIP_OFFSETS[idx % SLIP_OFFSETS.length];
          return (
            <div
              key={`${chip.icon}-${idx}`}
              className="animate-slip-subtle liquid-glass-prism absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 shadow-sm whitespace-nowrap"
              style={
                {
                  '--slip-dx': offset.dx,
                  '--slip-dy': offset.dy,
                  animationDelay: `${idx * 45}ms`,
                } as React.CSSProperties
              }
            >
              <FlightChipIcon kind={chip.icon} />
              <span className="text-[11px] font-medium text-slate-800 tabular-nums">
                {chip.label}
              </span>
            </div>
          );
        })}
      </div>

      {/* Smooth single-cubic SVG contrail revealed via progressive mask */}
      <svg
        width={geometry.vw}
        height={geometry.vh}
        viewBox={`0 0 ${geometry.vw} ${geometry.vh}`}
        fill="none"
        className="absolute inset-0 h-full w-full"
      >
        <defs>
          <mask id={geometry.maskId} maskUnits="userSpaceOnUse">
            <path
              ref={maskPathRef}
              d={geometry.d}
              stroke="#FFFFFF"
              strokeWidth="6"
              strokeLinecap="round"
              fill="none"
            />
          </mask>
        </defs>
        <path ref={pathRef} d={geometry.d} stroke="none" fill="none" />
        <g ref={trailGroupRef} mask={`url(#${geometry.maskId})`} opacity="0">
          <path
            d={geometry.d}
            stroke="#64748B"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeDasharray="4 7"
            fill="none"
          />
        </g>
      </svg>

      {/* Small frosted origami paper plane with plain N mark */}
      <div
        ref={planeRef}
        className="absolute left-0 top-0 will-change-transform"
        style={{ opacity: 0 }}
      >
        <div className="relative drop-shadow-[0_6px_12px_rgba(15,23,42,0.14)]">
          <svg viewBox="0 0 64 56" fill="none" className="h-9 w-10">
            <path
              d="M 4 28 L 58 10 L 26 36 Z"
              fill="#FFFFFF"
              stroke="#94A3B8"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path
              d="M 26 36 L 58 10 L 32 46 Z"
              fill="#E2E8F0"
              stroke="#94A3B8"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
            <path
              d="M 32 46 L 39 37 L 26 36 Z"
              fill="#CBD5E1"
              stroke="#94A3B8"
              strokeWidth="1.1"
              strokeLinejoin="round"
            />
            <path
              d="M 26 36 L 58 10 L 49 49 L 39 37 Z"
              fill="#F8FAFC"
              stroke="#94A3B8"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
          <NovaLogo className="absolute left-[18px] top-[14px] h-2.5 w-auto -rotate-12 text-slate-900" />
        </div>
      </div>
    </div>
  );
}
