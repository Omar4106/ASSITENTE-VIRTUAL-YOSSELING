export type SceneCaption = { chatId: string | null; text: string };
export function captionAt(text:string, charIndex:number) {
  const words = Array.from(text.matchAll(/\S+/g));
  if (!words.length) return '';
  let index = words.findIndex(w => (w.index ?? 0) + w[0].length > charIndex);
  if (index < 0) index = words.length-1;
  const start = Math.floor(index/8)*8;
  return words.slice(start,start+8).map(w=>w[0]).join(' ');
}
export function emitSceneCaption(chatId:string|null, text:string, charIndex=0) {
  window.dispatchEvent(new CustomEvent<SceneCaption>('yosseling:caption',{detail:{chatId,text:captionAt(text,charIndex)}}));
}
