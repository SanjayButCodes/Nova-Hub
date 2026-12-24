import { useState, type FormEvent } from 'react';
import { Check, ListChecks, Plus, Trash2 } from 'lucide-react';
import type { HabitItem } from '../types/hub';
import { calculateHabitProgress } from '../utils/deskLogic';
import { AnimatedNumber } from './AnimatedNumber';
import { EmptyState } from './EmptyState';

interface HabitsCardProps {
  habits: HabitItem[];
  onToggleHabit: (id: string, origin?: { x: number; y: number }) => void;
  onAddHabit: (title: string, origin?: { x: number; y: number }) => string | null;
  onDeleteHabit: (id: string, origin?: { x: number; y: number }) => void;
}

export function HabitsCard({
  habits,
  onToggleHabit,
  onAddHabit,
  onDeleteHabit,
}: HabitsCardProps) {
  const [newTitle, setNewTitle] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const progress = calculateHabitProgress(habits);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const btn = e.currentTarget.querySelector<HTMLElement>('button[type="submit"]');
    const rect = btn?.getBoundingClientRect();
    const origin = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : undefined;
    const error = onAddHabit(newTitle, origin);
    if (error) {
      setErrorMsg(error);
      return;
    }
    setNewTitle('');
    setErrorMsg(null);
  };

  return (
    <section
      aria-labelledby="habits-heading"
      className="liquid-glass animate-card-in animate-delay-1 flex flex-col rounded-3xl p-5"
    >
      {/* Header & Progress Summary */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2
            id="habits-heading"
            className="text-base font-semibold text-slate-900 tracking-tight"
          >
            Daily Habits &amp; Streaks
          </h2>
          <p
            className="mt-1 text-xs text-slate-600 tabular-nums"
            data-testid="habits-progress-text"
          >
            {progress.completed} of {progress.total} completed today (
            <AnimatedNumber value={progress.percentage} />%)
          </p>
        </div>

        <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
          {progress.completed}/{progress.total}
        </span>
      </div>

      {/* Progress Bar */}
      <div
        className={`mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-900/10 transition-shadow duration-300 ${
          progress.percentage === 100 && progress.total > 0
            ? 'ring-2 ring-emerald-400/50'
            : ''
        }`}
        role="progressbar"
        aria-valuenow={progress.percentage}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Daily habit completion progress"
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ease-out ${
            progress.percentage === 100 && progress.total > 0
              ? 'bg-emerald-600'
              : 'bg-blue-700'
          }`}
          style={{ width: `${progress.percentage}%` }}
        />
      </div>

      {/* Add Habit Form */}
      <form onSubmit={handleSubmit} className="mt-4" noValidate>
        <label htmlFor="add-habit-input" className="sr-only">
          Add a new daily habit
        </label>
        <div className="flex items-center gap-2">
          <input
            id="add-habit-input"
            type="text"
            value={newTitle}
            onChange={(e) => {
              setNewTitle(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="Add a daily habit (e.g., Stretch 10 mins)"
            maxLength={60}
            aria-invalid={errorMsg ? 'true' : 'false'}
            className="min-h-[44px] min-w-0 flex-1 rounded-2xl border border-white/85 bg-white/80 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
          />
          <button
            type="submit"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-2xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-transform hover:bg-slate-800 active:scale-95 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>
        {errorMsg && (
          <p role="alert" className="mt-1.5 text-xs font-medium text-red-700">
            {errorMsg}
          </p>
        )}
      </form>

      {/* Habits List or Empty State */}
      {habits.length === 0 ? (
        <EmptyState
          icon={<ListChecks className="h-4 w-4" aria-hidden="true" />}
          title="No habits yet"
          hint="Add one small daily habit above to start a streak."
        />
      ) : (
        <ul
          aria-label="Daily habits list"
          className="mt-4 divide-y divide-slate-200/60"
        >
          {habits.map((habit) => (
            <li
              key={habit.id}
              className="flex min-h-[48px] items-center justify-between gap-2 py-2 first:pt-1 last:pb-0"
            >
              <label className="flex min-h-[44px] flex-1 cursor-pointer items-center gap-3 select-none min-w-0">
                <input
                  type="checkbox"
                  checked={habit.completedToday}
                  onChange={(e) => {
                    const labelEl = e.currentTarget.closest('label');
                    const rect = labelEl?.getBoundingClientRect();
                    onToggleHabit(
                      habit.id,
                      rect
                        ? {
                            x: rect.left + Math.min(rect.width * 0.4, 100),
                            y: rect.top + rect.height / 2,
                          }
                        : undefined,
                    );
                  }}
                  className="peer sr-only"
                />
                <span
                  aria-hidden="true"
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-700 ${
                    habit.completedToday
                      ? 'animate-check-pop border-blue-700 bg-blue-700 text-white'
                      : 'border-slate-400 bg-white/80 text-transparent hover:border-slate-500'
                  }`}
                >
                  <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                </span>
                <span
                  className={`text-sm truncate ${
                    habit.completedToday
                      ? 'text-slate-500 line-through'
                      : 'text-slate-900 font-medium'
                  }`}
                >
                  {habit.title}
                </span>
              </label>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                  {habit.streak}d
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    onDeleteHabit(habit.id, {
                      x: rect.left + rect.width / 2,
                      y: rect.top + rect.height / 2,
                    });
                  }}
                  aria-label={`Delete habit ${habit.title}`}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-red-50/80 hover:text-red-700 active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
