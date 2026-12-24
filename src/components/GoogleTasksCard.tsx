import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronDown, ListTodo, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type {
  GoogleTaskItem,
  GoogleTaskList,
  PendingTaskMutation,
} from '../types/hub';
import { AnchoredPopover } from './AnchoredPopover';
import { EmptyState } from './EmptyState';

interface GoogleTasksCardProps {
  taskLists: GoogleTaskList[];
  selectedListId: string | null;
  tasks: GoogleTaskItem[];
  isLoading: boolean;
  error: string | null;
  onSelectList: (listId: string) => void;
  onRefreshTasks: (origin?: { x: number; y: number }) => void;
  onRequestMutation: (mutation: PendingTaskMutation) => void;
  onReauth: () => void;
}

export function GoogleTasksCard({
  taskLists,
  selectedListId,
  tasks,
  isLoading,
  error,
  onSelectList,
  onRefreshTasks,
  onRequestMutation,
  onReauth,
}: GoogleTasksCardProps) {
  const [newTitle, setNewTitle] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [listMenuOpen, setListMenuOpen] = useState(false);
  const listMenuRef = useRef<HTMLDivElement>(null);

  const selectedList =
    taskLists.find((l) => l.id === selectedListId) ?? taskLists[0] ?? null;

  const openTasksCount = tasks.filter((t) => t.status === 'needsAction').length;
  const completedCount = tasks.filter((t) => t.status === 'completed').length;

  useEffect(() => {
    if (!listMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Element;
      if (
        listMenuRef.current &&
        !listMenuRef.current.contains(target) &&
        !target.closest?.('[data-popover-portal]')
      ) {
        setListMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setListMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [listMenuOpen]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!selectedList) return;
    const trimmed = newTitle.trim();
    if (!trimmed) {
      setInputError('Enter a task title before adding.');
      return;
    }
    setInputError(null);
    onRequestMutation({
      type: 'create',
      taskListId: selectedList.id,
      title: trimmed,
    });
    setNewTitle('');
  };

  return (
    <section
      aria-labelledby="google-tasks-heading"
      className="liquid-glass animate-card-in flex flex-col rounded-3xl p-5"
    >
      {/* Header + Origin-Aware Task List Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2.5 pb-3.5 border-b border-slate-200/60">
        <div>
          <div className="flex items-center gap-2">
            <h2
              id="google-tasks-heading"
              className="text-base font-semibold text-slate-900 tracking-tight whitespace-nowrap"
            >
              Google Tasks
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-600 tabular-nums whitespace-nowrap">
            <span>{openTasksCount} open</span>
            <span aria-hidden="true" className="mx-1.5 text-slate-300">
              ·
            </span>
            <span>{completedCount} completed</span>
          </p>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          {taskLists.length > 0 && selectedList && (
            <div ref={listMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setListMenuOpen((prev) => !prev)}
                aria-expanded={listMenuOpen}
                aria-haspopup="menu"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-white/75 px-3 text-xs font-medium text-slate-800 transition-transform hover:bg-white active:scale-95 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                <ListTodo className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />
                <span className="max-w-[84px] truncate sm:max-w-[140px]">{selectedList.title}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${
                    listMenuOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {listMenuOpen && (
                <AnchoredPopover anchorRef={listMenuRef} width={208} align="right">
                <div
                  role="menu"
                  aria-label="Select Google Task list"
                  className="liquid-popover animate-origin-menu origin-top-right w-full rounded-2xl p-1.5"
                >
                  {taskLists.map((list) => {
                    const active = list.id === selectedList.id;
                    return (
                      <button
                        key={list.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => {
                          onSelectList(list.id);
                          setListMenuOpen(false);
                        }}
                        className={`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-3 text-xs font-medium transition-colors ${
                          active
                            ? 'bg-blue-600/10 text-blue-800 font-semibold'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <span className="truncate">{list.title}</span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
                </AnchoredPopover>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onRefreshTasks({
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
              });
            }}
            disabled={isLoading}
            aria-label="Refresh Google Tasks"
            className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl bg-white/75 px-2.5 text-xs font-medium text-slate-700 transition-transform hover:bg-white active:scale-95 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Add Task Form */}
      {selectedList && (
        <form onSubmit={handleSubmit} className="mt-4" noValidate>
          <label htmlFor="add-google-task-input" className="sr-only">
            Add a task to {selectedList.title}
          </label>
          <div className="flex items-center gap-2">
            <input
              id="add-google-task-input"
              type="text"
              value={newTitle}
              onChange={(e) => {
                setNewTitle(e.target.value);
                if (inputError) setInputError(null);
              }}
              placeholder={`Add task to ${selectedList.title}`}
              maxLength={120}
              aria-invalid={inputError ? 'true' : 'false'}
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
          {inputError && (
            <p role="alert" className="mt-1.5 text-xs font-medium text-red-700">
              {inputError}
            </p>
          )}
        </form>
      )}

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
                onRefreshTasks({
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
      {isLoading && tasks.length === 0 && !error && (
        <div className="mt-4 space-y-2.5" aria-busy="true" aria-label="Loading Google Tasks">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="skeleton h-12 rounded-2xl" />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!isLoading && !error && tasks.length === 0 && (
        <EmptyState
          icon={<ListTodo className="h-4 w-4" aria-hidden="true" />}
          title={`No tasks in ${selectedList?.title || 'this list'}`}
          hint="Type a task above and it will also show up on your Nova."
        />
      )}

      {/* Task Rows */}
      {tasks.length > 0 && (
        <ul
          aria-label="Google Tasks list"
          className="mt-4 divide-y divide-slate-200/60"
        >
          {tasks.map((task) => {
            const isCompleted = task.status === 'completed';
            return (
              <li
                key={task.id}
                className="flex min-h-[48px] items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
              >
                <button
                  type="button"
                  onClick={() =>
                    onRequestMutation({
                      type: 'toggle',
                      taskListId: task.taskListId,
                      task,
                      nextStatus: isCompleted ? 'needsAction' : 'completed',
                    })
                  }
                  aria-label={`${isCompleted ? 'Reopen' : 'Complete'} task ${task.title}`}
                  className="flex min-h-[44px] flex-1 items-center gap-3 text-left min-w-0 rounded-xl px-1 transition-colors hover:bg-white/45 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                      isCompleted
                        ? 'animate-check-pop border-blue-700 bg-blue-700 text-white'
                        : 'border-slate-400 bg-white/80 text-transparent'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <span
                      className={`block text-sm truncate ${
                        isCompleted
                          ? 'text-slate-500 line-through'
                          : 'text-slate-900 font-medium'
                      }`}
                    >
                      {task.title}
                    </span>
                    {task.notes && (
                      <span className="block text-xs text-slate-500 truncate">
                        {task.notes}
                      </span>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onRequestMutation({
                      type: 'delete',
                      taskListId: task.taskListId,
                      task,
                    })
                  }
                  aria-label={`Delete task ${task.title}`}
                  className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-500 transition-colors hover:bg-red-50/80 hover:text-red-700 active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
