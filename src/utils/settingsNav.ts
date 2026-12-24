export type SettingsSectionId = 'account' | 'nova' | 'notifications' | 'appearance' | 'ai' | 'firmware' | 'about';

export const SETTINGS_SECTIONS: ReadonlyArray<{ id: SettingsSectionId; label: string; slug: string }> = [
  { id: 'account', label: 'Account', slug: 'account' },
  { id: 'nova', label: 'Nova connection', slug: 'nova' },
  { id: 'notifications', label: 'Notifications', slug: 'notifications' },
  { id: 'appearance', label: 'Appearance', slug: 'appearance' },
  { id: 'ai', label: 'AI suggestions', slug: 'ai' },
  { id: 'firmware', label: 'Nova firmware', slug: 'firmware' },
  { id: 'about', label: 'About', slug: 'about' },
];

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = 'account';

export function isSettingsSection(value: unknown): value is SettingsSectionId {
  return SETTINGS_SECTIONS.some((s) => s.id === value);
}

/** "#settings" opens the default section, "#settings/ai" a specific one; anything else means closed. */
export function parseSettingsHash(hash: string): { open: boolean; section: SettingsSectionId } {
  const match = /^#settings(?:\/([\w-]*))?$/i.exec(hash.trim());
  if (!match) return { open: false, section: DEFAULT_SETTINGS_SECTION };
  const slug = (match[1] ?? '').toLowerCase();
  const section = SETTINGS_SECTIONS.find((s) => s.slug === slug);
  return { open: true, section: section?.id ?? DEFAULT_SETTINGS_SECTION };
}

/** `section: null` means the list of sections (phones) or the default tab (wide screens). */
export interface SettingsView {
  open: boolean;
  section: SettingsSectionId | null;
}

export function parseSettingsTarget(hash: string): SettingsView {
  const match = /^#settings(?:\/([\w-]*))?$/i.exec(hash.trim());
  if (!match) return { open: false, section: null };
  const slug = (match[1] ?? '').toLowerCase();
  return { open: true, section: SETTINGS_SECTIONS.find((s) => s.slug === slug)?.id ?? null };
}

export function buildSettingsHash(section: SettingsSectionId | null = null): string {
  const entry = SETTINGS_SECTIONS.find((s) => s.id === section);
  return entry ? `#settings/${entry.slug}` : '#settings';
}

/** Cancelable window event for the phone's Back button; whoever consumes it calls preventDefault(). */
export const NOVA_BACK_EVENT = 'nova:back';

/** On phones a section is a second level above the list; Back goes up one level before it closes. */
export function settingsBackAction(view: SettingsView, wide: boolean): 'up' | 'close' | 'none' {
  if (!view.open) return 'none';
  return !wide && view.section !== null ? 'up' : 'close';
}

/** Number of history entries Settings added on top of the page (0 for a deep link or an unknown entry). */
export function settingsHistoryDepth(state: unknown): number {
  const value = (state as { novaSettings?: unknown } | null)?.novaSettings;
  if (value === true) return 1;
  return typeof value === 'number' && value >= 1 ? Math.min(2, Math.floor(value)) : 0;
}

export interface SettingsNavEnv {
  getHash(): string;
  getHistoryState(): unknown;
  /** Path and query of the page without the hash. */
  baseUrl(): string;
  pushState(state: unknown, url: string): void;
  replaceState(state: unknown, url: string): void;
  go(delta: number): void;
}

/**
 * Keeps the Settings view and the URL in step. The URL is the source of truth for Back, Forward and deep links,
 * but history.go() is asynchronous, so while one is in flight the view follows the caller and the URL is
 * reconciled once the traversal lands. That is what makes close, then immediately reopen, work.
 */
export class SettingsNavigator {
  private view: SettingsView = { open: false, section: null };
  private pending = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly env: SettingsNavEnv;
  private readonly onChange: (view: SettingsView) => void;
  private readonly settleMs: number;

  /** settleMs: safety net that finishes a traversal that never reported back; 0 disables it. */
  constructor(env: SettingsNavEnv, onChange: (view: SettingsView) => void, settleMs = 700) {
    this.env = env;
    this.onChange = onChange;
    this.settleMs = settleMs;
  }

  getView(): SettingsView {
    return this.view;
  }

  /** Call for popstate, hashchange and once at start-up. */
  sync(): void {
    if (this.pending) {
      this.finishPending();
      return;
    }
    this.set(parseSettingsTarget(this.env.getHash()));
  }

  open(section: SettingsSectionId | null = null, opts: { replace?: boolean } = {}): void {
    if (this.pending) {
      if (section !== null || !this.view.open) this.set({ open: true, section });
      return;
    }
    const url = parseSettingsTarget(this.env.getHash());
    if (url.open) {
      if (section !== null && url.section !== section) {
        const state = this.env.getHistoryState();
        const depth = settingsHistoryDepth(state);
        const target = this.env.baseUrl() + buildSettingsHash(section);
        if (url.section === null && depth === 1 && !opts.replace) this.env.pushState({ novaSettings: 2 }, target);
        else this.env.replaceState(state, target);
      }
    } else {
      this.env.pushState({ novaSettings: 1 }, this.env.baseUrl() + buildSettingsHash(section));
    }
    this.set({ open: true, section: section ?? (url.open ? url.section : null) });
  }

  /** Phones: from a section back to the list. Returns false when there is no level to go up. */
  up(): boolean {
    if (!this.view.open || this.view.section === null) return false;
    const next: SettingsView = { open: true, section: null };
    if (this.pending) {
      this.set(next);
      return true;
    }
    const url = parseSettingsTarget(this.env.getHash());
    const state = this.env.getHistoryState();
    this.set(next);
    if (url.open && settingsHistoryDepth(state) >= 2) this.traverse(-1);
    else if (url.open && url.section !== null) this.env.replaceState(state, this.env.baseUrl() + buildSettingsHash(null));
    return true;
  }

  /** Returns false when Settings was not open. */
  close(): boolean {
    if (!this.view.open) return false;
    this.set({ open: false, section: null });
    if (this.pending) return true;
    this.leaveSettingsUrl();
    return true;
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private leaveSettingsUrl(): void {
    if (!parseSettingsTarget(this.env.getHash()).open) return;
    const depth = settingsHistoryDepth(this.env.getHistoryState());
    if (depth >= 1) this.traverse(-depth);
    else this.env.replaceState(null, this.env.baseUrl());
  }

  private traverse(delta: number): void {
    this.pending = true;
    if (this.settleMs > 0) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.finishPending(), this.settleMs);
    }
    this.env.go(delta);
  }

  private finishPending(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending = false;
    const want = this.view;
    const url = parseSettingsTarget(this.env.getHash());
    if (!want.open) {
      this.leaveSettingsUrl();
      return;
    }
    const target = this.env.baseUrl() + buildSettingsHash(want.section);
    if (!url.open) this.env.pushState({ novaSettings: 1 }, target);
    else if (url.section !== want.section) this.env.replaceState(this.env.getHistoryState(), target);
  }

  private set(next: SettingsView): void {
    if (next.open === this.view.open && next.section === this.view.section) return;
    this.view = next;
    this.onChange(next);
  }
}

export function createBrowserSettingsNav(onChange: (view: SettingsView) => void): SettingsNavigator {
  return new SettingsNavigator(
    {
      getHash: () => window.location.hash,
      getHistoryState: () => window.history.state,
      baseUrl: () => `${window.location.pathname}${window.location.search}`,
      pushState: (state, url) => window.history.pushState(state, '', url),
      replaceState: (state, url) => window.history.replaceState(state, '', url),
      go: (delta) => window.history.go(delta),
    },
    onChange,
  );
}

/** Asks whoever is listening to handle the phone's Back button; true when something consumed it. */
export function dispatchNovaBack(): boolean {
  const event = new CustomEvent(NOVA_BACK_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
