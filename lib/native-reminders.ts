import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { localKey } from './local-profile';
import { useSchedules, advance, type Schedule } from './routines';

export const nativeAndroid = () => Capacitor.getPlatform() === 'android';

export async function requestAlerts() {
  if (nativeAndroid()) return (await LocalNotifications.requestPermissions()).display === 'granted';
  return 'Notification' in window && await Notification.requestPermission() === 'granted';
}

// A rolling queue supports local wall-clock days and 15 minute recurrences.
// Do not put private reminder text on a locked device.
export function nextAlerts(list: Schedule[], now: number) {
  return list.filter(job => job.enabled && job.type === 'reminder').flatMap(job => {
    const times: number[] = [];
    let time = job.due;
    if (time <= now && job.repeat !== 'once') time = advance(time, job.repeat, now);
    while (time > now && times.length < 64) {
      times.push(time);
      if (job.repeat === 'once') break;
      time = advance(time, job.repeat, time);
    }
    return times;
  }).sort((a,b) => a-b).slice(0,64);
}

let chain = Promise.resolve();
export function refreshAlerts() {
  if (!nativeAndroid()) return;
  chain = chain.then(async () => {
    const pending = (await LocalNotifications.getPending()).notifications.filter(n => n.extra?.source === 'routine');
    const allowed = localStorage.getItem(localKey('agent-alerts')) === 'on' &&
      (await LocalNotifications.checkPermissions()).display === 'granted';
    const times = allowed ? nextAlerts(useSchedules.getState().list, Date.now()) : [];
    const notifications = times.map((time, i) => ({
      id: 735000 + i, title: 'Yosseling · Recordatorio', body: 'Abre Tareas para consultar tu recordatorio.',
      extra: {source:'routine'}, schedule: {at:new Date(time), allowWhileIdle: true},
    }));
    if (pending.length) await LocalNotifications.cancel({ notifications: pending.map(({id}) => ({id})) });
    if (notifications.length) await LocalNotifications.schedule({ notifications });
  }).catch(() => { useSchedules.setState({warning: 'No se pudieron programar avisos de Android. Comprueba los permisos.'}); });
}

export function monitorAlerts() {
  if (!nativeAndroid()) return;
  refreshAlerts();
  const unsubscribe = useSchedules.subscribe((state, previous) => {
    if (state.list !== previous.list) refreshAlerts();
  });
  window.addEventListener('focus', refreshAlerts);
  return () => { unsubscribe(); window.removeEventListener('focus', refreshAlerts); };
}
