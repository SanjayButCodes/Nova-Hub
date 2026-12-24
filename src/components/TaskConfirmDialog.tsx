import { useEffect, useRef } from 'react';
import { AlertTriangle, Check, PlusCircle, Trash2 } from 'lucide-react';
import type { PendingTaskMutation } from '../types/hub';

interface TaskConfirmDialogProps {
  mutation: PendingTaskMutation | null;
  listTitle: string;
  isSubmitting: boolean;
  onConfirm: (origin?: { x: number; y: number }) => void;
  onCancel: () => void;
}

export function TaskConfirmDialog({
  mutation,
  listTitle,
  isSubmitting,
  onConfirm,
  onCancel,
}: TaskConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  const isOpen = mutation !== null;

  // Keyboard: Escape closes, Tab stays inside the dialog, and focus returns to where it was.
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const buttons = () =>
      Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
    buttons()[0]?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = buttons();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previous?.focus?.();
    };
  }, [isOpen]);

  if (!mutation) return null;

  let title = '';
  let description = '';
  let confirmLabel = 'Confirm';
  let isDanger = false;

  if (mutation.type === 'create') {
    title = 'Add task to Google Tasks?';
    description = `Create "${mutation.title}" inside your "${listTitle}" list on Google Tasks.`;
    confirmLabel = 'Create Task';
  } else if (mutation.type === 'toggle') {
    const actionWord =
      mutation.nextStatus === 'completed' ? 'completed' : 'needs action';
    title = 'Update Google Task status?';
    description = `Mark "${mutation.task.title}" as ${actionWord} in "${listTitle}".`;
    confirmLabel =
      mutation.nextStatus === 'completed' ? 'Mark Complete' : 'Reopen Task';
  } else if (mutation.type === 'delete') {
    title = 'Delete Google Task?';
    description = `Permanently delete "${mutation.task.title}" from "${listTitle}" in Google Tasks. This cannot be undone.`;
    confirmLabel = 'Delete Task';
    isDanger = true;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/35 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] backdrop-blur-xs sm:items-center"
      role="presentation"
      onClick={onCancel}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-confirm-title"
        aria-describedby="task-confirm-desc"
        className="liquid-popover animate-origin-menu origin-bottom sm:origin-center w-full max-w-sm rounded-3xl p-5 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${
              isDanger
                ? 'bg-red-100 text-red-700'
                : 'bg-blue-100 text-blue-700'
            }`}
          >
            {mutation.type === 'delete' ? (
              <Trash2 className="h-5 w-5" aria-hidden="true" />
            ) : mutation.type === 'create' ? (
              <PlusCircle className="h-5 w-5" aria-hidden="true" />
            ) : mutation.nextStatus === 'completed' ? (
              <Check className="h-5 w-5" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            )}
          </div>

          <div className="min-w-0">
            <h3
              id="task-confirm-title"
              className="text-base font-semibold text-slate-900"
            >
              {title}
            </h3>
            <p
              id="task-confirm-desc"
              className="mt-1.5 text-sm leading-relaxed text-slate-600"
            >
              {description}
            </p>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="min-h-[44px] flex-1 rounded-2xl border border-slate-200 bg-white/80 px-4 text-sm font-medium text-slate-700 transition-transform hover:bg-white active:scale-[0.98] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onConfirm({
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
              });
            }}
            disabled={isSubmitting}
            className={`min-h-[44px] flex-1 rounded-2xl px-4 text-sm font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-60 ${
              isDanger
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-blue-700 hover:bg-blue-800'
            }`}
          >
            {isSubmitting ? 'Saving...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
