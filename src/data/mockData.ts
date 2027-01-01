import type { HabitItem } from '../types/hub';

// A few starter habits for a brand-new account. Delete or replace them in the app.
export const INITIAL_HABITS: HabitItem[] = [
  {
    id: 'hab-1',
    title: 'Drink water',
    streak: 0,
    completedToday: false,
    createdAt: '2026-01-01T08:00:00Z',
  },
  {
    id: 'hab-2',
    title: 'Posture and eye rest break',
    streak: 0,
    completedToday: false,
    createdAt: '2026-01-01T08:00:01Z',
  },
  {
    id: 'hab-3',
    title: 'Evening shutdown',
    streak: 0,
    completedToday: false,
    createdAt: '2026-01-01T08:00:02Z',
  },
];
