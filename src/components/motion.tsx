import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

const MotionContext = createContext(true);

function readReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

/** The operating system asks for less motion. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(readReducedMotion);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/** Turns the in-app "Plane Animations" setting and the system setting into one flag for the tree. */
export function MotionProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const reduced = usePrefersReducedMotion();
  const allowed = enabled && !reduced;

  // CSS can only hear the system setting by itself; this class carries the in-app switch.
  useEffect(() => {
    document.documentElement.classList.toggle('nova-motion-off', !enabled);
    return () => document.documentElement.classList.remove('nova-motion-off');
  }, [enabled]);

  return <MotionContext.Provider value={allowed}>{children}</MotionContext.Provider>;
}

/** False when motion should be skipped: the in-app switch is off or the system asks for less motion. */
export function useMotionAllowed(): boolean {
  return useContext(MotionContext);
}
