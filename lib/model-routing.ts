// Only server-defined model identifiers and known gateway aliases may reach the gateway.
export function isSimpleConversation(text: string): boolean {
  return /^[\s¡¿]*(?:hola(?:\s+yosseling)?|buen(?:os)?\s+d[ií]as|buenas(?:\s+(?:tardes|noches))?|muchas\s+gracias|gracias|hasta\s+luego|adi[oó]s|hello|hi|thanks|thank\s+you)[\s!¡?.¿]*$/i.test(text);
}
function hasMultipleRequests(text:string):boolean {
  const questions=(text.match(/\?/g)??[]).length;
  const items=(text.match(/(?:^|\n)\s*(?:\d+[.)]|[-•])\s+/g)??[]).length;
  return questions>1||items>1||/\b(?:adem[aá]s|tambi[eé]n|por otro lado|por [uú]ltimo|y (?:dime|explica|crea|haz|calcula|compara|resume|traduce|verifica|revisa|busca|analiza|responde|escribe|prepara)|both|also|and then)\b/i.test(text);
}
export function modelOrder(text: string, totalLength: number, base: string, auto: boolean, env = process.env) {
  const fast = env.FREELLMAPI_FAST_MODEL?.trim() || (base === 'auto:fast' && !env.FREELLMAPI_AUTO_MODEL?.trim() ? base : undefined);
  const general = env.FREELLMAPI_AUTO_MODEL?.trim() || (base === 'auto:fast' ? 'auto' : base);
  const complex = hasMultipleRequests(text) || text.length > 350 || totalLength > 4500
    || /\b(?:analiza|explica|razona|calcula|paso a paso|investiga|compara|corrige|verifica|planifica|resuelve|varias|m[uú]ltiples|simult[aá]neamente)\b/i.test(text);
  const task = /\b(?:typescript|python|javascript|react|sql|debug|funci[oó]n|c[oó]digo|programa|compila|refactoriza)\b/i.test(text)
    ? env.FREELLMAPI_CODE_MODEL || general
    : totalLength > 10000 || /\b(?:informe|documento|pdf|resumir|tesis)\b/i.test(text)
      ? env.FREELLMAPI_LONG_MODEL || general
      : /investiga|compara|fuentes|busca en internet/i.test(text)
        ? env.FREELLMAPI_RESEARCH_MODEL || general
        : !complex && totalLength < 350 ? fast || general : general;
  const candidates = auto ? [task,general,base,fast] : [complex && base === 'auto:fast' ? general : base,base,general,fast];
  return Array.from(new Set(candidates.map(s => s?.trim()).filter((s): s is string => Boolean(s))));
}
