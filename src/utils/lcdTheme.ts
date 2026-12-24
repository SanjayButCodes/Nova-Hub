/** The one look of the Nova screen: a classic 1602 module with a green backlight and dark pixels. */
export const LCD_COLORS = {
  glass: '#9bc53d',
  glassLight: '#a9d047',
  glassEdge: '#86ad32',
  pixel: '#14230a',
  ghost: '#14230a',
  ghostOpacity: 0.09,
} as const;

/** CSS background of the glass: a soft glow in the middle, a slightly darker edge. */
export const LCD_GLASS_BACKGROUND = `radial-gradient(ellipse at 50% 38%, ${LCD_COLORS.glassLight} 0%, ${LCD_COLORS.glass} 58%, ${LCD_COLORS.glassEdge} 100%)`;

/** Brightness factor for a percent value: the glass dims down to half, never to black. */
export function lcdDimFactor(brightnessPct: number): number {
  const pct = Number.isFinite(brightnessPct) ? Math.max(0, Math.min(100, brightnessPct)) : 100;
  return 0.5 + 0.5 * (pct / 100);
}
