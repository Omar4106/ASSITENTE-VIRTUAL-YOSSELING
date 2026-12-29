/** Only server-defined model identifiers may reach the gateway. */
export function modelOrder(text: string, totalLength: number, base: string, auto: boolean, env = process.env) {
  const fast = env.FREELLMAPI_FAST_MODEL?.trim();
  const general = env.FREELLMAPI_AUTO_MODEL?.trim() || base;
  const task = /\b(?:typescript|python|javascript|react|sql|debug|funci[oó]n|c[oó]digo|programa|compila|refactoriza)\b/i.test(text)
    ? env.FREELLMAPI_CODE_MODEL
    : totalLength > 10000 || /\b(?:informe|documento|pdf|resumir|tesis)\b/i.test(text)
      ? env.FREELLMAPI_LONG_MODEL
      : /investiga|compara|fuentes|busca en internet/i.test(text)
        ? env.FREELLMAPI_RESEARCH_MODEL
        : totalLength < 350 ? fast : general;
  const candidates = auto ? [task, general, base, fast] : [fast || base, base, general];
  return Array.from(new Set(candidates.map(s => s?.trim()).filter((s): s is string => Boolean(s))));
}
