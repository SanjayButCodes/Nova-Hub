import { useMemo } from 'react';
import { LCD_VIEW, lcdGhostPath, lcdLitPath, type LcdCustomGlyph } from '../utils/lcdFont';

export type LcdBacklight = 'green' | 'blue';

export const LCD_BACKLIGHTS: Record<
  LcdBacklight,
  { label: string; glass: string; pixel: string; ghost: string; ghostOpacity: number }
> = {
  green: { label: 'Green', glass: '#9bc53d', pixel: '#14230a', ghost: '#14230a', ghostOpacity: 0.09 },
  blue: { label: 'Blue', glass: '#2447c8', pixel: '#f2f6ff', ghost: '#ffffff', ghostOpacity: 0.07 },
};

export const LCD_BACKLIGHT_STORAGE_KEY = 'nova-hub.lcd-backlight';

export function loadLcdBacklight(): LcdBacklight {
  try {
    return window.localStorage.getItem(LCD_BACKLIGHT_STORAGE_KEY) === 'blue' ? 'blue' : 'green';
  } catch {
    return 'green';
  }
}

export function saveLcdBacklight(value: LcdBacklight): void {
  try {
    window.localStorage.setItem(LCD_BACKLIGHT_STORAGE_KEY, value);
  } catch {
    // The choice only lasts for this visit when storage is blocked.
  }
}

interface LcdDisplayProps {
  top: string;
  bottom: string;
  /** Pictures for the custom characters 1-7 (the index is the character code). */
  glyphs?: readonly LcdCustomGlyph[];
  backlight: LcdBacklight;
  /** Brightness in percent; the glass dims down to half. */
  brightnessPct?: number;
  /** Text for assistive technology. */
  label: string;
  className?: string;
}

/** A 16x2 character LCD drawn dot by dot, with the 5x8 custom characters of the Nova's firmware. */
export function LcdDisplay({
  top,
  bottom,
  glyphs,
  backlight,
  brightnessPct = 100,
  label,
  className = '',
}: LcdDisplayProps) {
  const glyphKey = glyphs ? glyphs.map((g) => g.rows.join('.')).join('/') : '';
  const lit = useMemo(() => lcdLitPath([top, bottom], glyphs), [top, bottom, glyphKey]);
  const colors = LCD_BACKLIGHTS[backlight];
  const dim = 0.5 + 0.5 * (Math.max(0, Math.min(100, brightnessPct)) / 100);

  return (
    <div
      className={`overflow-hidden rounded-lg transition-[filter] duration-500 ${className}`}
      style={{ background: colors.glass, filter: `brightness(${dim})` }}
    >
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${LCD_VIEW.width} ${LCD_VIEW.height}`}
        className="block w-full select-none"
      >
        <path d={lcdGhostPath()} fill={colors.ghost} fillOpacity={colors.ghostOpacity} />
        <path d={lit} fill={colors.pixel} />
      </svg>
    </div>
  );
}
