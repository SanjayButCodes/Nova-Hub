import type {
  AnnotatedCalendarEvent,
  BriefingWeather,
  GoogleTaskItem,
  HabitItem,
  UserLocationPref,
} from '../types/hub';
import { readBriefingFallback, type BriefingFallbackText } from '../utils/today';
import { apiFetch } from './api';

export async function fetchLiveWeather(params: {
  lat?: number;
  lon?: number;
  city?: string;
  tz?: string;
}): Promise<BriefingWeather> {
  const qs = new URLSearchParams();
  if (typeof params.lat === 'number' && typeof params.lon === 'number') {
    qs.set('lat', params.lat.toFixed(4));
    qs.set('lon', params.lon.toFixed(4));
  } else if (params.city && params.city.trim()) {
    qs.set('city', params.city.trim());
  } else if (params.tz) {
    qs.set('tz', params.tz);
  }

  const res = await apiFetch(`/api/weather?${qs.toString()}`);
  const data = (await res.json().catch(() => ({}))) as { weather?: BriefingWeather; error?: string };
  if (!res.ok || !data.weather) {
    throw new Error(data.error || 'Could not load live weather.');
  }
  return data.weather;
}

export interface GeneratedBriefingResult {
  summaryLine: string;
  highlights: string[];
  tips: string[];
  voiceScript: string;
  generatedAt: string;
}

/** The server has no GEMINI_API_KEY, so only weather and schedule are shown. */
export class AiBriefingDisabledError extends Error {
  constructor() {
    super('AI briefing is off.');
    this.name = 'AiBriefingDisabledError';
  }
}

/** Gemini failed; the server still sent a plain summary of the day that can be shown instead. */
export class AiBriefingUnavailableError extends Error {
  constructor(
    message: string,
    readonly fallback: BriefingFallbackText | null,
  ) {
    super(message);
    this.name = 'AiBriefingUnavailableError';
  }
}

export async function generatePersonalizedBriefing(params: {
  userName: string;
  weather: BriefingWeather;
  events: AnnotatedCalendarEvent[];
  tasks: GoogleTaskItem[];
  habits: HabitItem[];
  userNeeds: string;
  /** Free-text style wishes from Settings > AI suggestions. */
  briefingPreferences?: string;
  now: Date;
}): Promise<GeneratedBriefingResult> {
  const res = await apiFetch('/api/briefing', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      userName: params.userName,
      localTime: params.now.toLocaleString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
      userNeeds: params.userNeeds,
      briefingPreferences: params.briefingPreferences ?? '',
      weather: params.weather,
      events: params.events.map((e) => ({
        title: e.title,
        startTime: e.startTime,
        endTime: e.endTime,
        status: e.status,
      })),
      tasks: params.tasks.map((t) => ({
        title: t.title,
        status: t.status,
        due: t.due,
      })),
      habits: params.habits.map((h) => ({
        title: h.title,
        streak: h.streak,
        completedToday: h.completedToday,
      })),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    briefing?: GeneratedBriefingResult;
    error?: string;
    code?: string;
  };
  if (data.code === 'ai_disabled') throw new AiBriefingDisabledError();
  if (!res.ok || !data.briefing) {
    throw new AiBriefingUnavailableError(
      data.error || 'Could not generate AI daily briefing.',
      readBriefingFallback(data),
    );
  }
  return data.briefing;
}

export function detectBrowserCoordinates(): Promise<{ lat: number; lon: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
        });
      },
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 4500, maximumAge: 600000 },
    );
  });
}

export function buildDefaultLocationPref(): UserLocationPref {
  return {
    mode: 'gps',
    city: '',
    needs: 'Stay hydrated, protect focus blocks, keep streaks steady',
  };
}
