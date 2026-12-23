import { isOpenTask } from "./tasks";

/**
 * Smaller tasks inside a task, and tasks that wait for other tasks. Pure: no database, no session.
 *
 *  - A smaller task is a normal task with its own owner, reviewer and access. Being linked gives nobody access to the other task.
 *  - One level only: a smaller task cannot be split again. A task is finished or cancelled only when its smaller tasks are.
 *  - "Waits for" is information, not a lock: when the last task it waits for ends, the owner is told. Circles are refused.
 *  - A title is shown only to someone who can open that task; everyone else sees that there is one.
 */
export const MAX_SUBTASKS = 50;
export const MAX_WAITS = 20;
export const canSplitTask = (t: { status: string; parentId: string | null }) => isOpenTask(t.status) && t.parentId === null;

export const openSubtasksMessage = (n: number) => `${n} smaller ${n === 1 ? "task is" : "tasks are"} still open. Finish or cancel ${n === 1 ? "it" : "them"} first.`;

/** Would "task waits for target" close a circle? `waits` lists what each task already waits for. */
export function closesCircle(taskId: string, targetId: string, waits: Map<string, string[]>): boolean {
  const seen = new Set<string>(), todo = [targetId];
  while (todo.length) {
    const id = todo.pop()!;
    if (id === taskId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    todo.push(...(waits.get(id) ?? []));
  }
  return false;
}
