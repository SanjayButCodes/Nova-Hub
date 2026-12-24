export interface ClipboardEnv {
  clipboard?: { writeText?: (text: string) => Promise<void> } | null;
  /** Legacy path: creates a hidden textarea and runs execCommand('copy'). */
  legacyCopy?: (text: string) => boolean;
}

function legacyCopyViaTextarea(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.setAttribute('aria-hidden', 'true');
  // Off-screen and non-scrolling so the page never jumps or shows a keyboard.
  area.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;pointer-events:none;font-size:16px;';
  const active = document.activeElement as HTMLElement | null;
  document.body.appendChild(area);
  try {
    area.focus({ preventScroll: true });
    area.select();
    area.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
    active?.focus?.({ preventScroll: true });
  }
}

function defaultEnv(): ClipboardEnv {
  return {
    clipboard: typeof navigator !== 'undefined' ? navigator.clipboard : null,
    legacyCopy: legacyCopyViaTextarea,
  };
}

/** Copies text; resolves true on success and false when every method failed. Never throws. */
export async function copyText(text: string, env: ClipboardEnv = defaultEnv()): Promise<boolean> {
  if (env.clipboard?.writeText) {
    try {
      await env.clipboard.writeText(text);
      return true;
    } catch {
      // Insecure origin or WebView without permission: fall through to the legacy path.
    }
  }
  try {
    return env.legacyCopy?.(text) ?? false;
  } catch {
    return false;
  }
}
