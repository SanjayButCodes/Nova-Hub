import type {
  RawGoogleCalendarEvent,
  RawGoogleTask,
  RawGoogleTaskList,
} from '../src/types/google';
import { WorkspaceError, type Workspace } from './google';
import type { UserRecord } from './store';

const DEMO_LIST: RawGoogleTaskList = { id: 'demo-list', title: 'My Tasks (demo)' };

function dateKey(date: Date): string {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

function at(base: Date, dayOffset: number, hour: number, minute: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, hour, minute);
}

/** Sample events around "now" so the app has something to show without Google. */
export function buildDemoEvents(now: Date): RawGoogleCalendarEvent[] {
  const events: RawGoogleCalendarEvent[] = [];
  const timed: Array<[string, number, number, number, number, string]> = [
    ['Morning standup', 9, 0, 9, 30, 'Huddle room'],
    ['Design review', 10, 30, 11, 30, 'Google Meet'],
    ['Lunch break', 13, 0, 13, 45, ''],
    ['Focus block: ESP32 firmware', 15, 0, 16, 30, 'Desk'],
    ['Evening workout', 18, 30, 19, 15, 'Gym'],
  ];

  for (let day = 0; day <= 7; day++) {
    // Fewer events on later days so the week view looks natural.
    const count = day === 0 ? timed.length : 2 + (day % 3);
    timed.slice(0, count).forEach(([summary, sh, sm, eh, em, location], idx) => {
      events.push({
        id: `demo-${day}-${idx}`,
        summary,
        location,
        status: 'confirmed',
        start: { dateTime: at(now, day, sh, sm).toISOString() },
        end: { dateTime: at(now, day, eh, em).toISOString() },
      });
    });
  }

  events.push({
    id: 'demo-allday',
    summary: 'Sample all-day event',
    status: 'confirmed',
    start: { date: dateKey(at(now, 1, 0, 0)) },
    end: { date: dateKey(at(now, 2, 0, 0)) },
  });
  return events;
}

function eventRange(event: RawGoogleCalendarEvent): [number, number] {
  const startRaw = event.start?.dateTime ?? `${event.start?.date}T00:00:00`;
  const endRaw = event.end?.dateTime ?? `${event.end?.date}T00:00:00`;
  return [new Date(startRaw).getTime(), new Date(endRaw).getTime()];
}

/** Stands in for Google when DEMO_MODE=true. Tasks live in memory only. */
export class DemoWorkspace implements Workspace {
  private tasks: RawGoogleTask[] = [
    { id: 'demo-task-1', title: 'Review project notes', status: 'needsAction' },
    { id: 'demo-task-2', title: 'Reply to emails', status: 'needsAction' },
    { id: 'demo-task-3', title: 'Water the plants', status: 'completed' },
  ];

  isLinked(): boolean {
    return true;
  }

  forget(): void {}

  async listEvents(_user: UserRecord, timeMin: string, timeMax: string) {
    const min = new Date(timeMin).getTime();
    const max = new Date(timeMax).getTime();
    return buildDemoEvents(new Date())
      .filter((event) => {
        const [start, end] = eventRange(event);
        return start < max && end > min;
      })
      .sort((a, b) => eventRange(a)[0] - eventRange(b)[0]);
  }

  async listTaskLists() {
    return [DEMO_LIST];
  }

  async listTasks(_user: UserRecord, listId: string) {
    return listId === DEMO_LIST.id ? [...this.tasks] : [];
  }

  async createTask(_user: UserRecord, _listId: string, input: { title: string; notes?: string }) {
    const task: RawGoogleTask = {
      id: `demo-task-${Date.now()}`,
      title: input.title,
      notes: input.notes,
      status: 'needsAction',
      updated: new Date().toISOString(),
    };
    this.tasks.unshift(task);
    return task;
  }

  async setTaskStatus(
    _user: UserRecord,
    _listId: string,
    taskId: string,
    status: 'needsAction' | 'completed',
  ) {
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) throw new WorkspaceError('Task not found.', 404);
    task.status = status;
    task.updated = new Date().toISOString();
    return { ...task };
  }

  async deleteTask(_user: UserRecord, _listId: string, taskId: string) {
    this.tasks = this.tasks.filter((t) => t.id !== taskId);
  }
}
