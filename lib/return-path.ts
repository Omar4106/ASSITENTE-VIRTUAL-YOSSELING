export function safeReturnPath(raw: string): string {
  if (!/^\/(?![\/\\])/.test(raw) || /[\\\u0000-\u001f]/.test(raw)) return '/';
  try {
    const url = new URL(raw, 'https://app.invalid');
    if (url.origin !== 'https://app.invalid' || url.pathname.startsWith('//')) return '/';
    return url.pathname + url.search + url.hash;
  } catch {
    return '/';
  }
}
