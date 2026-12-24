import { useMemo } from 'react';
import { LCD_VIEW, lcdGhostPath, lcdLitPath, type LcdCustomGlyph } from '../utils/lcdFont';
import { LCD_COLORS, LCD_GLASS_BACKGROUND, lcdDimFactor } from '../utils/lcdTheme';

interface LcdDisplayProps {
  top: string;
  bottom: string;
  /** Pictures for the custom characters 1-7 (the index is the character code). */
  glyphs?: readonly LcdCustomGlyph[];
  /** Brightness in percent; the glass dims down to half. */
  brightnessPct?: number;
  /** Text for assistive technology. */
  label: string;
  className?: string;
}

/** A 16x2 character LCD drawn dot by dot, with the 5x8 custom characters of the Nova's firmware. */
export function LcdDisplay({ top, bottom, glyphs, brightnessPct = 100, label, className = '' }: LcdDisplayProps) {
  const glyphKey = glyphs ? glyphs.map((g) => g.rows.join('.')).join('/') : '';
  const lit = useMemo(() => lcdLitPath([top, bottom], glyphs), [top, bottom, glyphKey]);

  return (
    <div
      className={`overflow-hidden rounded-lg shadow-[inset_0_0_0_1px_rgba(20,35,10,0.35),inset_0_2px_6px_rgba(20,35,10,0.3)] transition-[filter] duration-500 ${className}`}
      style={{
        background: LCD_GLASS_BACKGROUND,
        filter: `brightness(${lcdDimFactor(brightnessPct)})`,
      }}
    >
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${LCD_VIEW.width} ${LCD_VIEW.height}`}
        className="block w-full select-none"
      >
        <path d={lcdGhostPath()} fill={LCD_COLORS.ghost} fillOpacity={LCD_COLORS.ghostOpacity} />
        <path d={lit} fill={LCD_COLORS.pixel} />
      </svg>
    </div>
  );
}
