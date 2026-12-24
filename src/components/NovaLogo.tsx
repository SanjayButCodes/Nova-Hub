import { useEffect, useRef, useState } from 'react';

interface NovaLogoProps {
  className?: string;
  label?: string;
  showEyes?: boolean;
  withLegs?: boolean;
  animatedEyes?: boolean;
  arrivedKey?: number;
  pressedKey?: number;
}

/**
 * Nova N mascot logo.
 * - Default: plain N mark (TopHeader, Nova card, plane wing).
 * - Login screen: `showEyes` + `animatedEyes` (no legs).
 * - Bottom 4th menu tab: `showEyes` + `animatedEyes` + `withLegs`
 *   (legs animate whenever pressed or when information arrives).
 */
export function NovaLogo({
  className = 'h-7 w-auto',
  label,
  showEyes = false,
  withLegs = false,
  animatedEyes = false,
  arrivedKey = 0,
  pressedKey = 0,
}: NovaLogoProps) {
  const gazeLeftRef = useRef<SVGGElement | null>(null);
  const gazeRightRef = useRef<SVGGElement | null>(null);
  const [isLegActive, setIsLegActive] = useState(false);
  const legTimerRef = useRef<number | null>(null);
  const prevArrivedRef = useRef(arrivedKey);
  const prevPressedRef = useRef(pressedKey);

  // Pupils follow the mouse. They are moved directly on the DOM so a pointer move never re-renders the logo,
  // and finger taps are ignored (every tap would make the eyes jerk toward the tapped button).
  useEffect(() => {
    if (!showEyes || !animatedEyes || typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let rafId: number | null = null;
    let pendingX = 0;
    let pendingY = 0;

    const commitGaze = () => {
      rafId = null;
      const transform = `translate(${pendingX}px, ${pendingY}px)`;
      if (gazeLeftRef.current) gazeLeftRef.current.style.transform = transform;
      if (gazeRightRef.current) gazeRightRef.current.style.transform = transform;
    };

    const handlePointer = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const vw = Math.max(window.innerWidth, 1);
      const vh = Math.max(window.innerHeight, 1);
      const nx = (e.clientX / vw - 0.5) * 2;
      const ny = (e.clientY / vh - 0.5) * 2;
      pendingX = Number((nx * 1.55).toFixed(2));
      pendingY = Number((ny * 1.45).toFixed(2));
      if (rafId === null) {
        rafId = window.requestAnimationFrame(commitGaze);
      }
    };

    window.addEventListener('pointermove', handlePointer, { passive: true });
    window.addEventListener('pointerdown', handlePointer, { passive: true });

    const left = gazeLeftRef.current;
    const right = gazeRightRef.current;
    return () => {
      window.removeEventListener('pointermove', handlePointer);
      window.removeEventListener('pointerdown', handlePointer);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (left) left.style.transform = '';
      if (right) right.style.transform = '';
    };
  }, [animatedEyes, showEyes]);

  // Animate legs & celebratory hop whenever bottom Nova is pressed OR receives info
  useEffect(() => {
    if (!withLegs) return;
    const arrivedChanged = arrivedKey !== prevArrivedRef.current && arrivedKey > 0;
    const pressedChanged = pressedKey !== prevPressedRef.current && pressedKey > 0;
    prevArrivedRef.current = arrivedKey;
    prevPressedRef.current = pressedKey;

    if (!arrivedChanged && !pressedChanged) return;

    setIsLegActive(false);
    const frameId = window.requestAnimationFrame(() => {
      setIsLegActive(true);
    });

    if (legTimerRef.current !== null) {
      window.clearTimeout(legTimerRef.current);
    }
    legTimerRef.current = window.setTimeout(() => {
      setIsLegActive(false);
      legTimerRef.current = null;
    }, 1050);

    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [arrivedKey, pressedKey, withLegs]);

  useEffect(() => {
    return () => {
      if (legTimerRef.current !== null) {
        window.clearTimeout(legTimerRef.current);
      }
    };
  }, []);

  const viewBox = withLegs ? '0 0 120 128' : '0 0 120 100';

  const gazeStyle =
    showEyes && animatedEyes
      ? { transition: 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)' }
      : undefined;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={viewBox}
      fill="none"
      className={`${className} ${isLegActive ? 'animate-nova-hop' : ''}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {/* Thick sculpted N body */}
      <path
        fill="currentColor"
        d="M 0.5 99.5 C 1.2 84.0 3.8 62.0 7.5 42.0 C 12.8 18.0 21.0 0.0 36.0 0.0 C 48.5 0.0 56.5 14.0 64.5 36.0 C 71.5 55.0 76.8 81.5 83.0 81.5 C 88.2 81.5 93.8 57.5 97.8 34.5 C 99.8 22.0 100.8 12.0 101.6 6.2 C 102.2 1.8 104.8 0.0 110.0 0.0 L 119.5 0.0 C 117.8 18.0 114.8 43.0 110.4 65.0 C 104.8 88.0 95.8 99.8 83.2 99.8 C 70.2 99.8 62.2 85.0 54.4 62.5 C 47.4 42.5 42.2 17.5 36.0 17.5 C 30.2 17.5 25.0 39.0 21.2 65.0 C 19.6 76.5 18.8 86.0 18.0 91.5 C 17.2 97.0 14.2 99.5 9.0 99.5 Z"
      />

      {/* Googly Eyes (login screen + bottom navigation mascot only) */}
      {showEyes && (
        <>
          <circle cx="14.5" cy="49.5" r="5.1" fill="#FFFFFF" />
          <g ref={gazeLeftRef} style={gazeStyle}>
            <g
              className={animatedEyes ? 'animate-nova-eye-left' : undefined}
              style={animatedEyes ? { transformOrigin: '14.5px 49.5px' } : undefined}
            >
              <circle cx="15.3" cy="49.4" r="2.65" fill="currentColor" />
              <circle cx="16.2" cy="48.5" r="1.0" fill="#FFFFFF" />
            </g>
          </g>

          <circle cx="104.5" cy="49.5" r="5.1" fill="#FFFFFF" />
          <g ref={gazeRightRef} style={gazeStyle}>
            <g
              className={animatedEyes ? 'animate-nova-eye-right' : undefined}
              style={animatedEyes ? { transformOrigin: '104.5px 49.5px' } : undefined}
            >
              <circle cx="105.3" cy="49.4" r="2.65" fill="currentColor" />
              <circle cx="106.2" cy="48.5" r="1.0" fill="#FFFFFF" />
            </g>
          </g>
        </>
      )}

      {/* Cartoon Legs & Shoes (only rendered on bottom navigation mascot; animate on press or receive) */}
      {withLegs && (
        <g>
          <g
            className={isLegActive ? 'animate-nova-leg-kick-left' : undefined}
            style={{ transformOrigin: '8px 98px' }}
          >
            <path
              fill="currentColor"
              d="M 5.5 98 L 10.5 98 C 10.0 106 8.5 113 7.5 118.5 C 12.0 119.5 16.5 121.5 17.0 125.0 C 17.2 126.4 15.8 127.0 12.0 126.8 C 7.0 126.5 2.0 125.0 1.2 123.5 C 0.6 122.2 1.8 119.0 3.2 114.5 C 4.5 110.0 5.2 104.5 5.5 98 Z"
            />
          </g>
          <g
            className={isLegActive ? 'animate-nova-leg-kick-right' : undefined}
            style={{ transformOrigin: '84px 97px' }}
          >
            <path
              fill="currentColor"
              d="M 81.5 97 L 86.5 97 C 87.2 105 87.8 113 87.5 119.0 C 92.5 119.0 97.5 121.0 98.0 124.5 C 98.2 126.2 96.5 126.6 91.5 126.6 C 85.5 126.6 82.2 126.2 82.0 124.5 C 81.8 121.0 82.8 117.0 82.8 111.5 C 82.8 106.0 82.0 101.5 81.5 97 Z"
            />
          </g>
        </g>
      )}
    </svg>
  );
}
