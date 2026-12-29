// Solo observa la reproducción. Nunca pide acceso al micrófono ni cambia la salida.
export function animateVoice(audio: HTMLAudioElement, blob: Blob) {
  let clip: Float32Array | undefined;
  let frame = 0;
  let released = false;
  function send(level: number) {
    window.dispatchEvent(new CustomEvent("yosseling:mouth", { detail: level }));
  }
  function tick() {
    if (released || audio.ended || audio.paused) return;
    const start = (audio.currentTime * 12000) | 0;
    let energy = 0;
    if (clip)
      for (let i = start; i < start + 480 && i < clip.length; i += 3)
        energy += clip[i] * clip[i];
    send(
      clip
        ? Math.min(1, Math.max(0, Math.sqrt(energy / 160) * 7.2 - 0.022))
        : 0.67,
    );
    frame = requestAnimationFrame(tick);
  }
  function pause() {
    cancelAnimationFrame(frame);
    send(-1);
  }
  function play() {
    cancelAnimationFrame(frame);
    tick();
  }
  function release() {
    released = true;
    pause();
    clip = undefined;
    audio.removeEventListener("playing", play);
    for (const e of ["pause", "waiting"]) audio.removeEventListener(e, pause);
    for (const e of ["ended", "emptied", "error", "abort"])
      audio.removeEventListener(e, release);
  }
  audio.addEventListener("playing", play);
  for (const e of ["pause", "waiting"]) audio.addEventListener(e, pause);
  for (const e of ["ended", "emptied", "error", "abort"])
    audio.addEventListener(e, release);
  if (typeof OfflineAudioContext === "undefined" || blob.size > 16000000)
    return;
  void blob
    .arrayBuffer()
    .then((bytes) =>
      new OfflineAudioContext(1, 1, 12000).decodeAudioData(bytes),
    )
    .then((buffer) => {
      if (!released) clip = buffer.getChannelData(0);
    })
    .catch(() => {
      /* temporización simple */
    });
}
