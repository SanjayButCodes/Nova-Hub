import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

interface AnchoredPopoverProps {
  anchorRef: RefObject<HTMLElement | null>;
  width: number;
  align?: 'left' | 'right';
  children: ReactNode;
}

const MARGIN = 8;

// Rendered in <body> so the menu is never trapped under the dock by the page's stacking contexts.
export function AnchoredPopover({ anchorRef, width, align = 'left', children }: AnchoredPopoverProps) {
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const update = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const w = Math.min(width, window.innerWidth - MARGIN * 2);
      const wanted = align === 'right' ? rect.right - w : rect.left;
      const left = Math.max(MARGIN, Math.min(wanted, window.innerWidth - w - MARGIN));
      const h = boxRef.current?.offsetHeight ?? 0;
      let top = rect.bottom + 6;
      if (top + h > window.innerHeight - MARGIN) {
        // Flip above the anchor when it fits there, otherwise slide up inside the viewport.
        const above = rect.top - 6 - h;
        top = above >= MARGIN ? above : Math.max(MARGIN, window.innerHeight - h - MARGIN);
      }
      setPos({ top, left, width: w });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [anchorRef, width, align]);

  return createPortal(
    <div
      ref={boxRef}
      data-popover-portal
      className="fixed z-[45]"
      style={pos ?? { top: 0, left: 0, width, visibility: 'hidden' }}
    >
      {children}
    </div>,
    document.body,
  );
}
