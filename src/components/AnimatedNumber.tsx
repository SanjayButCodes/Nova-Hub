import { useEffect, useRef, useState } from 'react';
import { useMotionAllowed } from './motion';

interface AnimatedNumberProps {
  value: number;
  durationMs?: number;
  /** Turns the in-between value into text; by default whole numbers while counting. */
  format?: (value: number) => string;
}

/** Counts from the old value to the new one. With motion off it just shows the new value. */
export function AnimatedNumber({ value, durationMs = 450, format }: AnimatedNumberProps) {
  const motion = useMotionAllowed();
  const [display, setDisplay] = useState(value);
  const shown = useRef(value);

  useEffect(() => {
    if (!motion || shown.current === value) {
      shown.current = value;
      setDisplay(value);
      return;
    }
    const from = shown.current;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      shown.current = progress === 1 ? value : from + (value - from) * eased;
      setDisplay(shown.current);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, durationMs, motion]);

  if (format) return <>{format(display)}</>;
  // Whole numbers while counting; the exact value (decimals included) once it has arrived.
  return <>{display === value ? String(value) : Math.round(display)}</>;
}
