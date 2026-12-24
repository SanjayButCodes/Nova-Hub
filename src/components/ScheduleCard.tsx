import { useState } from 'react';
import { Calendar, CalendarDays, ChevronDown, ExternalLink, RefreshCw } from 'lucide-react';
import type {
  CalendarEvent,
  ScheduleAnalysis,
  ScheduleRangeMode,
} from '../types/hub';
import {
  formatDateKeyHeading,
  formatDisplayTime,
  formatShortClock,
  groupCalendarEventsByDate,
} from '../utils/deskLogic';

interface ScheduleCardProps {
  schedule: ScheduleAnalysis;
  rangeMode: ScheduleRangeMode;
  selectedDateKey: string;
  laterEvents: CalendarEvent[];
  lastSyncedAt: string;
  isLoading: boolean;
  error: string | null;
  onChangeRange: (mode: ScheduleRangeMode, dateKey?: string) => void;
  onRefreshSchedule: (origin?: { x: number; y: number }) => void;
  onReauth: () => void;
}

const RANGE_OPTIONS: Array<{ id: Exclude<ScheduleRangeMode, 'date'>; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'tomorrow', label: 'Tomorrow' },
  { id: 'week', label: '7 Days' },
];

export function ScheduleCard({
  schedule,
  rangeMode,
  selectedDateKey,
  laterEvents,
  lastSyncedAt,
  isLoading,
  error,
  onChangeRange,
  onRefreshSchedule,
  onReauth,
}: ScheduleCardProps) {
  const [showCompleted, setShowCompleted] = useState(false);
  const syncedDate = new Date(lastSyncedAt);
  const syncedLabel = Number.isNaN(syncedDate.getTime())
    ? 'Just now'
    : formatShortClock(syncedDate);

  const highlightEvent = schedule.currentEvent ?? schedule.nextUpEvent;
  const highlightTitle = schedule.currentEvent ? 'In Progress' : 'Next Up';

  const isTodayMode = rangeMode === 'today';
  const visibleTodayEvents = schedule.events.filter(
    (event) => showCompleted || event.status !== 'past',
  );
  // A single remaining event is already shown in the highlight card above.
  const showTodayList =
    visibleTodayEvents.length > 0 &&
    !(visibleTodayEvents.length === 1 && visibleTodayEvents[0].id === highlightEvent?.id);
  const groupedLaterDays = groupCalendarEventsByDate(laterEvents, selectedDateKey);

  const headingTitle =
    rangeMode === 'today'
      ? "Today's Schedule"
      : rangeMode === 'tomorrow'
        ? "Tomorrow's Calendar"
        : rangeMode === 'week'
          ? 'Next 7 Days'
          : formatDateKeyHeading(selectedDateKey);

  const sublineText = isTodayMode
    ? `${schedule.remainingCount} remaining · ${schedule.completedCount} done`
    : `${laterEvents.length} ${laterEvents.length === 1 ? 'event' : 'events'}`;

  return (
    <section
      aria-labelledby="schedule-heading"
      className="liquid-glass animate-card-in flex flex-col rounded-3xl p-5"
    >
      {/* Card Header */}
      <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/60">
        <div className="min-w-0">
          <h2
            id="schedule-heading"
            className="text-base font-semibold text-slate-900 tracking-tight truncate"
          >
            {headingTitle}
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-600 tabular-nums">
            <span className="whitespace-nowrap">{sublineText}</span>
            <span aria-hidden="true" className="hidden text-slate-300 sm:inline">
              ·
            </span>
            <span className="whitespace-nowrap">Synced {syncedLabel}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            onRefreshSchedule({
              x: rect.left + rect.width / 2,
              y: rect.top + rect.height / 2,
            });
          }}
          disabled={isLoading}
          aria-label="Refresh Google Calendar schedule"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-white/75 px-3 text-xs font-medium text-slate-700 transition-transform hover:bg-white hover:text-slate-900 active:scale-95 disabled:opacity-60 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* Range Switcher (Today / Tomorrow / 7 Days / Pick Date) */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Schedule date range"
          className="inline-flex items-center gap-1 rounded-xl bg-slate-900/5 p-1"
        >
          {RANGE_OPTIONS.map((opt) => {
            const active = rangeMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeRange(opt.id)}
                aria-pressed={active}
                className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-all active:scale-95 whitespace-nowrap ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <label className="relative inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-white/75 px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-white focus-within:ring-2 focus-within:ring-blue-600/20">
          <CalendarDays className="h-3.5 w-3.5 text-blue-700 shrink-0" aria-hidden="true" />
          <span className="sr-only">Pick calendar date</span>
          <input
            type="date"
            aria-label="Jump to calendar date"
            value={selectedDateKey}
            onChange={(e) => {
              if (e.target.value) {
                onChangeRange('date', e.target.value);
              }
            }}
            className="bg-transparent font-mono text-xs text-slate-800 focus:outline-none tabular-nums"
          />
        </label>
      </div>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-red-200 bg-red-50/85 p-3.5 text-xs text-red-800"
        >
          <span>{error}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onRefreshSchedule({
                  x: rect.left + rect.width / 2,
                  y: rect.top + rect.height / 2,
                });
              }}
              className="rounded-lg bg-white px-2.5 py-1.5 font-semibold text-red-800 hover:bg-red-100"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={onReauth}
              className="rounded-lg bg-red-700 px-2.5 py-1.5 font-semibold text-white hover:bg-red-800"
            >
              Reconnect Google
            </button>
          </div>
        </div>
      )}

      {/* Loading Skeleton */}
      {isLoading &&
        ((isTodayMode && schedule.events.length === 0) ||
          (!isTodayMode && laterEvents.length === 0)) &&
        !error && (
          <div
            className="mt-4 space-y-3"
            aria-busy="true"
            aria-label="Loading Google Calendar events"
          >
            <div className="skeleton h-20 rounded-2xl" />
            <div className="skeleton h-12 rounded-2xl" />
            <div className="skeleton h-12 rounded-2xl" />
          </div>
        )}

      {/* TODAY VIEW */}
      {isTodayMode && !error && (
        <div key="today-view" className="animate-card-in">
          {!isLoading && (
            <div className="mt-4" data-testid="schedule-next-up">
              {highlightEvent ? (
                <div className="rounded-2xl border border-blue-200/90 bg-blue-50/75 p-4">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold text-blue-800">
                    <span>{highlightTitle}</span>
                    <span className="font-mono tabular-nums">
                      {highlightEvent.isAllDay
                        ? 'All day'
                        : `${formatDisplayTime(highlightEvent.startTime)} – ${formatDisplayTime(highlightEvent.endTime)}`}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm font-semibold text-slate-900">
                    {highlightEvent.title}
                  </p>
                  {highlightEvent.location && (
                    <p className="mt-0.5 text-xs text-slate-600">
                      {highlightEvent.location}
                      <span aria-hidden="true" className="mx-1.5 text-slate-300">
                        ·
                      </span>
                      <span className="capitalize">{highlightEvent.category}</span>
                    </p>
                  )}
                  {schedule.currentEvent && schedule.nextUpEvent && (
                    <p className="mt-2 border-t border-blue-200/70 pt-2 text-xs text-blue-900/90 tabular-nums">
                      Next up at {formatDisplayTime(schedule.nextUpEvent.startTime)}:{' '}
                      {schedule.nextUpEvent.title}
                    </p>
                  )}
                </div>
              ) : schedule.events.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300/80 bg-white/45 p-5 text-center">
                  <Calendar className="mx-auto h-5 w-5 text-slate-500" aria-hidden="true" />
                  <p className="mt-2 text-sm font-medium text-slate-800">
                    No events today
                  </p>
                  <button
                    type="button"
                    onClick={() => onChangeRange('week')}
                    className="mt-2.5 inline-flex min-h-[34px] items-center rounded-xl bg-white/85 px-3 text-xs font-medium text-blue-700 hover:bg-white"
                  >
                    See upcoming 7 days
                  </button>
                </div>
              ) : (
                <div className="liquid-glass-subtle rounded-2xl p-4 text-xs font-medium text-slate-600">
                  No more events today
                </div>
              )}
            </div>
          )}

          {schedule.completedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowCompleted((prev) => !prev)}
              aria-expanded={showCompleted}
              className="-ml-2 mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-2 text-xs font-medium text-slate-600 transition-colors hover:bg-white/70 hover:text-slate-900"
            >
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-200 ${
                  showCompleted ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
              <span>
                {showCompleted ? 'Hide' : 'Show'} {schedule.completedCount} completed
              </span>
            </button>
          )}

          {showTodayList && (
            <ul
              aria-label="Today's events list"
              className="mt-2 divide-y divide-slate-200/60"
            >
              {visibleTodayEvents.map((event) => {
                const isPast = event.status === 'past';
                const isHighlighted = event.isNextUp || event.status === 'current';

                return (
                  <li
                    key={event.id}
                    className={`flex min-h-[52px] items-start justify-between gap-3 py-3 first:pt-1 last:pb-0 ${
                      isPast ? 'opacity-55' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                        <span>
                          {event.isAllDay
                            ? 'All day'
                            : `${formatDisplayTime(event.startTime)} – ${formatDisplayTime(event.endTime)}`}
                        </span>
                      </div>
                      <p
                        className={`mt-0.5 text-sm font-medium ${
                          isPast
                            ? 'text-slate-500 line-through'
                            : isHighlighted
                              ? 'text-slate-900 font-semibold'
                              : 'text-slate-800'
                        }`}
                      >
                        {event.title}
                      </p>
                      {event.location && (
                        <p className="mt-0.5 text-xs text-slate-500 truncate">
                          {event.location}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!event.isAllDay && (
                        <span
                          className={`text-xs font-medium ${
                            event.status === 'current'
                              ? 'text-emerald-700'
                              : event.isNextUp
                                ? 'text-blue-700'
                                : isPast
                                  ? 'text-slate-500'
                                  : 'text-slate-500'
                          }`}
                        >
                          {event.status === 'current'
                            ? 'Active'
                            : event.isNextUp
                              ? 'Next up'
                              : isPast
                                ? 'Done'
                                : 'Scheduled'}
                        </span>
                      )}
                      {event.htmlLink && (
                        <a
                          href={event.htmlLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${event.title} in Google Calendar`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-white/80 hover:text-slate-700"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* TOMORROW / 7 DAYS / PICKED DATE VIEW */}
      {!isTodayMode && !isLoading && !error && (
        <div key={`${rangeMode}-${selectedDateKey}`} className="animate-card-in mt-4">
          {groupedLaterDays.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300/80 bg-white/45 p-5 text-center">
              <Calendar className="mx-auto h-5 w-5 text-slate-500" aria-hidden="true" />
              <p className="mt-2 text-sm font-medium text-slate-800">
                No events found for this range
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {groupedLaterDays.map((day) => (
                <div key={day.dateKey} className="space-y-1.5">
                  {rangeMode === 'week' && (
                    <h3 className="text-xs font-semibold text-blue-800 tracking-wide">
                      {day.dateLabel}
                    </h3>
                  )}
                  <ul
                    aria-label={`Events for ${day.dateLabel}`}
                    className="divide-y divide-slate-200/60"
                  >
                    {day.events.map((event) => (
                      <li
                        key={`${day.dateKey}-${event.id}`}
                        className="flex min-h-[50px] items-start justify-between gap-3 py-2.5 first:pt-1 last:pb-0"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-xs text-slate-500 font-mono tabular-nums">
                            {event.isAllDay
                              ? 'All day'
                              : `${formatDisplayTime(event.startTime)} – ${formatDisplayTime(event.endTime)}`}
                          </div>
                          <p className="mt-0.5 text-sm font-medium text-slate-900">
                            {event.title}
                          </p>
                          {event.location && (
                            <p className="mt-0.5 text-xs text-slate-500 truncate">
                              {event.location}
                            </p>
                          )}
                        </div>

                        {event.htmlLink && (
                          <a
                            href={event.htmlLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${event.title} in Google Calendar`}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-white/80 hover:text-slate-700"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
