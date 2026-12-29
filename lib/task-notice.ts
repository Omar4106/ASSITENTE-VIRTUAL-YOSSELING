import { toast } from 'sonner';
import { localKey } from './local-profile';

export function notifyTask(title: string, detail: string) {
  toast(title, { description: detail });
  try {
    if (document.hidden && localStorage.getItem(localKey('agent-alerts')) === 'on' && Notification.permission === 'granted') {
      new Notification('Yosseling', { body: title + '. Abre el panel de tareas para ver los detalles.' });
    }
  } catch { /* El informe también se conserva en el panel. */ }
}
