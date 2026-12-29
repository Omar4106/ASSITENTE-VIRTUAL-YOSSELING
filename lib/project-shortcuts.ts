export type ShortcutProject = { id: string; createdAt: number; updatedAt: number };
export type ProjectShortcuts = { pinned: string[]; hidden: string[] };
export type ShortcutAction = 'pin' | 'unpin' | 'hide' | 'show';
export function localCalendarDay(timestamp: number) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}-${date.getMonth()+1}-${date.getDate()}`;
}
export function normalizeProjectShortcuts(value: unknown): ProjectShortcuts {
  const obj = value && typeof value === 'object' ? value as Partial<ProjectShortcuts> : {};
  const ids = (list: unknown): string[] => Array.isArray(list) ? [...new Set(list.filter((id): id is string => typeof id === 'string' && id.length > 0))] : [];
  const pinned = ids(obj.pinned);
  return { pinned, hidden: ids(obj.hidden).filter(id => !pinned.includes(id)) };
}
export function updateProjectShortcut(previous: ProjectShortcuts, id: string, action: ShortcutAction): ProjectShortcuts {
  const pinned = new Set(previous.pinned), hidden = new Set(previous.hidden);
  if (action === 'pin') { pinned.add(id); hidden.delete(id); }
  if (action === 'unpin') pinned.delete(id);
  if (action === 'hide') { pinned.delete(id); hidden.add(id); }
  if (action === 'show') hidden.delete(id);
  return { pinned: [...pinned], hidden: [...hidden] };
}
export function isTodayProject(project: ShortcutProject, day: string) {
  return localCalendarDay(project.createdAt) === day;
}
export function visibleProjectShortcuts<T extends ShortcutProject>(projects: T[], prefs: ProjectShortcuts, day: string) {
  const pinned = new Set(prefs.pinned), hidden = new Set(prefs.hidden);
  return projects.filter(project => pinned.has(project.id) || (!hidden.has(project.id) && isTodayProject(project, day)))
    .sort((a,b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)) || b.updatedAt-a.updatedAt);
}
