import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Bell, ChevronLeft, ChevronRight, HardDriveUpload, Info, Palette, Sparkles, UserRound, Wifi, X } from 'lucide-react';
import type { AuthUser, NovaDeviceStatus, PushNotificationConfig } from '../types/hub';
import {
  DEFAULT_SETTINGS_SECTION,
  NOVA_BACK_EVENT,
  SETTINGS_SECTIONS,
  settingsBackAction,
  type SettingsSectionId,
} from '../utils/settingsNav';
import { THEME_LABELS, type ThemePref } from '../utils/theme';
import { DevicePairingCard } from './DevicePairingCard';
import { AboutSection } from './settings/AboutSection';
import { AccountSection } from './settings/AccountSection';
import { AiSuggestionsSection } from './settings/AiSuggestionsSection';
import { AppearanceSection } from './settings/AppearanceSection';
import { FirmwareSection } from './settings/FirmwareSection';
import { NotificationsSection } from './settings/NotificationsSection';
import './settings/settings.css';
import { useDialogFocus } from './useDialogFocus';
import { version as APP_VERSION } from '../../package.json';

interface SettingsSheetProps {
  open: boolean;
  /** null: the list of sections (phones) or the default tab (wide screens). */
  section: SettingsSectionId | null;
  onSectionChange: (id: SettingsSectionId | null, opts?: { replace?: boolean }) => void;
  /** Phones: leave a section and show the list again. */
  onUp: () => void;
  onClose: () => void;
  user: AuthUser;
  isDemo: boolean;
  googleLinked: boolean;
  googleConfigured: boolean;
  aiEnabled: boolean;
  themePref: ThemePref;
  onThemePref: (pref: ThemePref) => void;
  animationsEnabled: boolean;
  onToggleAnimations: (enabled: boolean) => void;
  pushConfig: PushNotificationConfig;
  pushStatusNotice: string | null;
  onEnablePushAlerts: () => void;
  onUpdatePushConfig: (next: PushNotificationConfig) => void;
  onTestPushAlert: () => void;
  novaStatus: NovaDeviceStatus;
  onReconnectGoogle: () => void;
  onSignOut: () => void;
  briefingPreferences: string;
  onBriefingPreferences: (next: string) => void;
  onRefreshBriefing: () => void;
  isRefreshingBriefing: boolean;
  lastBriefingTapMs: number | null;
  onRequestFirmwareUpdate: (targetVersion: string | null, force: boolean) => Promise<string | null>;
}

const SECTION_META: Record<SettingsSectionId, { icon: typeof Bell; description: string }> = {
  account: { icon: UserRound, description: 'Who is signed in and how Google is connected.' },
  nova: { icon: Wifi, description: 'Server address and device token for your Nova, plus setup steps.' },
  notifications: { icon: Bell, description: 'Alerts in this browser for events and alarms.' },
  appearance: { icon: Palette, description: 'Light or dark theme and motion.' },
  ai: { icon: Sparkles, description: 'Tell the AI what to focus on in your daily briefing.' },
  firmware: { icon: HardDriveUpload, description: 'Update the software running on your Nova over Wi-Fi.' },
  about: { icon: Info, description: 'Version, connection summary and privacy.' },
};

/** Keep in step with the transition durations in settings.css. */
const EXIT_MS = 300;

function useIsWide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setWide(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

/** Returns the last non-null value for `ms` after the value turns null, so an exit animation has content to show. */
function useLingering<T>(value: T | null, ms: number): T | null {
  const [last, setLast] = useState<T | null>(value);
  if (value !== null && value !== last) setLast(value);
  useEffect(() => {
    if (value !== null) return;
    const timer = window.setTimeout(() => setLast(null), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return value ?? last;
}

export function SettingsSheet(props: SettingsSheetProps) {
  const { open, section, onSectionChange, onUp, onClose, novaStatus } = props;
  const panelRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const detailScrollRef = useRef<HTMLDivElement>(null);
  const wideScrollRef = useRef<HTMLDivElement>(null);
  const wide = useIsWide();

  // The panel stays mounted while it animates out; a reopen in that window just reverses the transition.
  const [prevOpen, setPrevOpen] = useState(open);
  const [lingering, setLingering] = useState(false);
  if (open !== prevOpen) {
    setPrevOpen(open);
    setLingering(!open);
  }
  useEffect(() => {
    if (!lingering) return;
    const timer = window.setTimeout(() => setLingering(false), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [lingering]);
  const visible = open || lingering;

  // A fresh mount paints once in the closed state so the open transition has a start.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (!visible) {
      setEntered(false);
      return;
    }
    if (!open) return;
    let second = 0;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      window.cancelAnimationFrame(first);
      window.cancelAnimationFrame(second);
    };
  }, [visible, open]);
  const shown = open && entered;

  // While closing, the content keeps the section it had instead of sliding back to the list.
  const [held, setHeld] = useState<SettingsSectionId | null>(section);
  if (open && held !== section) setHeld(section);
  const shownSection = open ? section : held;
  const detailId = useLingering(shownSection, EXIT_MS + 40);
  const detailActive = shownSection !== null;
  const activeId = shownSection ?? DEFAULT_SETTINGS_SECTION;

  const stateRef = useRef({ open, section, wide, onUp, onClose });
  stateRef.current = { open, section, wide, onUp, onClose };
  const goBack = () => {
    const s = stateRef.current;
    if (settingsBackAction({ open: s.open, section: s.section }, s.wide) === 'up') s.onUp();
    else s.onClose();
  };

  useDialogFocus(open, panelRef, goBack);

  // The phone's Back button reaches us as a cancelable `nova:back` event; consuming it keeps the app from exiting.
  useEffect(() => {
    if (!visible) return;
    const onBack = (e: Event) => {
      if (e.defaultPrevented) return;
      e.preventDefault();
      if (stateRef.current.open) goBack();
    };
    window.addEventListener(NOVA_BACK_EVENT, onBack);
    return () => window.removeEventListener(NOVA_BACK_EVENT, onBack);
  }, [visible]);

  // Every opening starts at the top; a section opened again starts at the top too.
  useEffect(() => {
    if (open && listScrollRef.current) listScrollRef.current.scrollTop = 0;
  }, [open]);
  useEffect(() => {
    if (!open) return;
    if (detailScrollRef.current) detailScrollRef.current.scrollTop = 0;
    if (wideScrollRef.current) wideScrollRef.current.scrollTop = 0;
  }, [open, section, wide]);

  // Phones: focus follows the push navigation (section -> its page, back -> the row that was tapped).
  const prevSectionRef = useRef(section);
  useEffect(() => {
    const prev = prevSectionRef.current;
    prevSectionRef.current = section;
    if (!open || wide) return;
    if (section && !prev) detailRef.current?.focus({ preventScroll: true });
    else if (!section && prev) document.getElementById(`settings-row-${prev}`)?.focus({ preventScroll: true });
  }, [open, wide, section]);

  if (!visible) return null;

  const closeAndSignOut = () => {
    onClose();
    props.onSignOut();
  };

  const renderBody = (id: SettingsSectionId): ReactNode => {
    switch (id) {
      case 'account':
        return (
          <AccountSection
            user={props.user}
            isDemo={props.isDemo}
            googleLinked={props.googleLinked}
            googleConfigured={props.googleConfigured}
            onReconnectGoogle={props.onReconnectGoogle}
            onSignOut={closeAndSignOut}
          />
        );
      case 'nova':
        return (
          <DevicePairingCard
            novaStatus={novaStatus}
            googleLinked={props.googleLinked}
            isDemo={props.isDemo}
            onReconnectGoogle={props.onReconnectGoogle}
          />
        );
      case 'notifications':
        return (
          <NotificationsSection
            pushConfig={props.pushConfig}
            statusNotice={props.pushStatusNotice}
            onEnable={props.onEnablePushAlerts}
            onUpdate={props.onUpdatePushConfig}
            onTest={props.onTestPushAlert}
          />
        );
      case 'appearance':
        return (
          <AppearanceSection
            themePref={props.themePref}
            onThemePref={props.onThemePref}
            animationsEnabled={props.animationsEnabled}
            onToggleAnimations={props.onToggleAnimations}
          />
        );
      case 'ai':
        return (
          <AiSuggestionsSection
            value={props.briefingPreferences}
            onChange={props.onBriefingPreferences}
            aiEnabled={props.aiEnabled}
            isRefreshing={props.isRefreshingBriefing}
            lastRefreshTapMs={props.lastBriefingTapMs}
            onRefresh={props.onRefreshBriefing}
          />
        );
      case 'firmware':
        return <FirmwareSection novaStatus={novaStatus} onRequestUpdate={props.onRequestFirmwareUpdate} />;
      case 'about':
        return (
          <AboutSection
            isDemo={props.isDemo}
            aiEnabled={props.aiEnabled}
            novaStatus={novaStatus}
            onGoToSection={(id) => onSectionChange(id, { replace: wide })}
          />
        );
    }
  };

  const summaries: Record<SettingsSectionId, string> = {
    account: props.user.email,
    nova: novaStatus.isOnline ? 'Online' : novaStatus.lastSeenAt ? 'Offline' : 'Not set up',
    notifications: props.pushConfig.permissionState === 'granted' ? 'On' : 'Off',
    appearance: THEME_LABELS[props.themePref],
    ai: props.briefingPreferences ? `${props.briefingPreferences.length}/400` : 'Default',
    firmware: novaStatus.firmwareVersion ?? 'Unknown version',
    about: APP_VERSION,
  };

  const onTabKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = SETTINGS_SECTIONS.findIndex((s) => s.id === activeId);
    let next = index;
    if (e.key === 'ArrowDown') next = (index + 1) % SETTINGS_SECTIONS.length;
    else if (e.key === 'ArrowUp') next = (index - 1 + SETTINGS_SECTIONS.length) % SETTINGS_SECTIONS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = SETTINGS_SECTIONS.length - 1;
    else return;
    e.preventDefault();
    const target = SETTINGS_SECTIONS[next].id;
    onSectionChange(target, { replace: true });
    window.requestAnimationFrame(() => document.getElementById(`settings-tab-${target}`)?.focus());
  };

  const active = SETTINGS_SECTIONS.find((s) => s.id === activeId) ?? SETTINGS_SECTIONS[0];
  const ActiveIcon = SECTION_META[active.id].icon;
  const detail = SETTINGS_SECTIONS.find((s) => s.id === detailId) ?? null;
  const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700';

  return (
    <div
      className={`ns-root nova-settings fixed inset-0 z-[55] ${wide ? 'flex items-center justify-center p-6' : ''}`}
      data-state={shown ? 'open' : 'closed'}
      data-wide={wide}
      role="presentation"
    >
      {wide && <div className="ns-scrim" onClick={onClose} aria-hidden="true" />}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        inert={!open}
        className={`ns-panel relative flex min-h-0 flex-col overflow-clip bg-slate-50 text-slate-900 ${
          wide
            ? 'h-[min(800px,calc(100dvh-3rem))] w-[min(1040px,100%)] rounded-3xl border border-slate-200 shadow-2xl'
            : 'h-full w-full'
        }`}
      >
        {wide ? (
          <>
            <header className="flex shrink-0 items-center gap-2 border-b border-slate-200 bg-slate-50 px-6 py-4">
              <h2 id="settings-title" className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight text-slate-900">
                Settings
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close settings"
                className={`inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-200 hover:text-slate-900 ${focusRing}`}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </header>
            <div className="flex min-h-0 flex-1">
              <div
                role="tablist"
                aria-orientation="vertical"
                aria-label="Settings sections"
                onKeyDown={onTabKeyDown}
                className="flex w-[240px] shrink-0 flex-col gap-1 overflow-y-auto border-r border-slate-200 p-3"
              >
                {SETTINGS_SECTIONS.map((s) => {
                  const Icon = SECTION_META[s.id].icon;
                  const selected = s.id === activeId;
                  return (
                    <button
                      key={s.id}
                      id={`settings-tab-${s.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls="settings-panel"
                      tabIndex={selected ? 0 : -1}
                      onClick={() => onSectionChange(s.id, { replace: true })}
                      className={`ns-tab flex min-h-[44px] w-full items-center gap-3 rounded-2xl border px-3.5 text-left text-sm ${focusRing} ${
                        selected
                          ? 'border-slate-200 bg-white font-semibold text-blue-700 shadow-xs'
                          : 'border-transparent font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="truncate">{s.label}</span>
                    </button>
                  );
                })}
              </div>
              <div
                ref={wideScrollRef}
                id="settings-panel"
                role="tabpanel"
                aria-labelledby={`settings-tab-${active.id}`}
                className="ns-scroll min-w-0 flex-1 overflow-y-auto"
                style={{ scrollbarGutter: 'stable' }}
              >
                <div key={active.id} className="ns-enter ns-body mx-auto w-full max-w-[720px] px-8 py-6">
                  <div className="mb-5 flex items-start gap-3">
                    <ActiveIcon className="mt-1 h-5 w-5 shrink-0 text-slate-700" aria-hidden="true" />
                    <div className="min-w-0">
                      <h3 className="text-xl font-semibold tracking-tight text-slate-900">{active.label}</h3>
                      <p className="mt-0.5 text-sm text-slate-600">{SECTION_META[active.id].description}</p>
                    </div>
                  </div>
                  {renderBody(active.id)}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div
              className="ns-layer ns-list bg-slate-50"
              data-covered={detailActive}
              inert={detailActive}
              aria-hidden={detailActive || undefined}
            >
              <header className="ns-header flex shrink-0 items-center gap-1 border-b border-slate-200 bg-slate-50 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close settings"
                  className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-800 hover:bg-slate-200 ${focusRing}`}
                >
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <h2 id="settings-title" className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight text-slate-900">
                  Settings
                </h2>
              </header>
              <div ref={listScrollRef} className="ns-scroll min-h-0 flex-1 overflow-y-auto">
                <div className="ns-pad mx-auto w-full max-w-[720px] pt-3">
                  <ul className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                    {SETTINGS_SECTIONS.map((s) => {
                      const Icon = SECTION_META[s.id].icon;
                      return (
                        <li key={s.id} className="border-b border-slate-200 last:border-b-0">
                          <button
                            id={`settings-row-${s.id}`}
                            type="button"
                            onClick={() => onSectionChange(s.id)}
                            className={`ns-row flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2 text-left ${focusRing} focus-visible:-outline-offset-2`}
                          >
                            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                              <Icon className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-semibold text-slate-900">{s.label}</span>
                              <span className="block truncate text-xs text-slate-600">{summaries[s.id]}</span>
                            </span>
                            <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>
            </div>

            <div
              ref={detailRef}
              tabIndex={-1}
              role="region"
              aria-label={detail?.label ?? 'Settings section'}
              className="ns-layer ns-detail bg-slate-50 outline-none"
              data-active={detailActive}
              inert={!detailActive}
              aria-hidden={!detailActive || undefined}
            >
              <header className="ns-header flex shrink-0 items-center gap-1 border-b border-slate-200 bg-slate-50 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
                <button
                  type="button"
                  onClick={onUp}
                  aria-label="Back to settings"
                  className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-800 hover:bg-slate-200 ${focusRing}`}
                >
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <h3 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight text-slate-900">
                  {detail?.label ?? ''}
                </h3>
              </header>
              <div ref={detailScrollRef} className="ns-scroll min-h-0 flex-1 overflow-y-auto">
                {detail && (
                  <div key={detail.id} className="ns-fade ns-pad ns-body mx-auto w-full max-w-[720px] pt-4">
                    <p className="mb-4 text-sm text-slate-600">{SECTION_META[detail.id].description}</p>
                    {renderBody(detail.id)}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
