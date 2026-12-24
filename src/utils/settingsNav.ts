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

export function buildSettingsHash(section: SettingsSectionId): string {
  const entry = SETTINGS_SECTIONS.find((s) => s.id === section);
  return `#settings/${entry?.slug ?? DEFAULT_SETTINGS_SECTION}`;
}
