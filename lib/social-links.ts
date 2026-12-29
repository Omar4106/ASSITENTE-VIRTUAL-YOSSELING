/** Limpia escapes de Markdown al pegar enlaces desde mensajes y documentos. */
export function cleanSocialLink(text: string) {
  return text.trim().replace(/\\([:./?&=_-])/g, '$1').replace(/[\\.,;!?)\]}>»”]+$/g, '');
}

export function youtubeId(url: string) {
  try {
    const parsed = new URL(cleanSocialLink(url));
    if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname.replace(/^www\./, '');
    const id = host === 'youtu.be' ? parsed.pathname.split('/')[1]
      : /^(?:(?:m|music|mobile)\.)?youtube\.com$/.test(host)
        ? parsed.pathname === '/watch' ? parsed.searchParams.get('v')
          : parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/]+)/i)?.[1] : null;
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}

export function socialLinks(text: string) {
  const matches = cleanSocialLink(text).match(/https?:\/\/(?:(?:www|m|mobile|music)\.)?(?:(?:vt\.|vm\.)?tiktok\.com|(?:reel\.)?instagram\.com|instagr\.am|facebook\.com|fb\.watch|fb\.gg|fb\.com|youtu\.be|youtube\.com|twitter\.com|x\.com|t\.co|pinterest\.com|pin\.it|reddit\.com|redd\.it)\/[^\s<>"']+/gi) ?? [];
  const seen = new Set<string>();
  return matches.map(cleanSocialLink).filter(url => {
    const key = youtubeId(url) ?? url;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
