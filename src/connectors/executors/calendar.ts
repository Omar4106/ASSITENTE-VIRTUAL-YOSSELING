import { createGoogleClient } from '../server/google';
import { failResult, okResult, safeExecute, str, type ConnectorExecuteArgs, type ConnectorExecutionContext } from '../types';

const timestamp = (s: string) => /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(s) && Number.isFinite(Date.parse(s));

interface Event {
  id?: string; summary?: string; location?: string;
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
}

function brief(event: Event) {
  return { id: event.id, title: event.summary || 'Sin título', start: event.start?.dateTime || event.start?.date,
    end: event.end?.dateTime || event.end?.date, location: event.location };
}

export async function executeCalendar({ action, params }: ConnectorExecuteArgs, ctx: ConnectorExecutionContext) {
  return safeExecute(async () => {
    const request = createGoogleClient('calendar', ctx);
    const start = str(params.start);
    const end = str(params.end);
    if ((start && !timestamp(start)) || (end && !timestamp(end)) || (start && end && Date.parse(end) <= Date.parse(start))) {
      return failResult('Indica un intervalo válido con fecha, hora y zona horaria.', 'INVALID_ARGUMENT', 400);
    }
    if (action === 'list_events' || action === 'test') {
      const query = new URLSearchParams({
        timeMin: start || new Date().toISOString(), singleEvents: 'true', orderBy: 'startTime',
        maxResults: action === 'test' ? '1' : String(Math.max(1, Math.min(20, Math.trunc(Number(params.limit) || 10)))),
        fields: 'items(id,summary,start,end,location)',
      });
      if (end) query.set('timeMax', end);
      if (str(params.query)) query.set('q', str(params.query).slice(0, 250));
      const response = await request('events?' + query);
      if (!response.ok) return failResult('No se pudo consultar el calendario principal. Comprueba Google Calendar API.', 'UPSTREAM_ERROR', 502);
      if (action === 'test') return okResult('Google Calendar conectado.');
      const events: Event[] = (await response.json()).items ?? [];
      return okResult(events.length ? 'Eventos del calendario principal.' : 'No hay eventos en este intervalo.', { data: events.map(brief) });
    }
    if (action !== 'create_event' && action !== 'update_event') return failResult('Acción desconocida.', 'ACTION_NOT_FOUND', 400);
    const edit = action === 'update_event';
    const id = str(params.id);
    const title = str(params.title).slice(0, 300);
    if ((edit && !/^[\w-]{1,256}$/.test(id)) || (!edit && (!title || !start)) || Boolean(start) !== Boolean(end) || (!title && !start)) {
      return failResult('Revisa el título, el identificador y las fechas de inicio y fin.', 'INVALID_ARGUMENT', 400);
    }
    const response = await request(edit ? 'events/' + id : 'events', {
      method: edit ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(title && { summary: title }), ...(start && { start: { dateTime: start }, end: { dateTime: end } }) }),
    });
    if (!response.ok) return failResult('Google no pudo guardar el evento. Revisa las fechas y el acceso.', 'UPSTREAM_ERROR', 502);
    const event = await response.json().catch(() => null) as Event | null;
    if (!event?.id?.trim() || (edit && event.id !== id)) {
      return failResult('Falta la confirmación de Google. Consulta la agenda antes de repetir la operación.', 'UPSTREAM_ERROR', 502);
    }
    return okResult(edit ? 'Evento actualizado.' : 'Evento creado.', { data: brief(event) });
  });
}
