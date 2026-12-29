import { create } from 'zustand';
type Panel = { tab: 'batch' | 'tasks' | 'history' | null; input: string };
export const useTaskPanel = create<Panel>(() => ({ tab: null, input: '' }));
export function openTaskPanel(tab: Panel['tab'], input = '') {
  useTaskPanel.setState({ tab, input });
}
