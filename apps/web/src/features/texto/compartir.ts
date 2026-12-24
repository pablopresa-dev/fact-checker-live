async function registerShare() {
  const workers = navigator.serviceWorker;
  // Tras actualizar, el primer envío aún lo ha recibido el registro antiguo, que controla esta página.
  const previous = workers.controller;
  const registration = await workers.register("/sw.js", { scope: "/compartir-texto" });
  // El registro antiguo también controlaba la portada y sus fuentes. Conserva los demás.
  void workers.getRegistrations().then((all) =>
    all.find((r) => r.scope === location.origin + "/")?.unregister()
  ).catch(() => {});
  return registration.active ?? previous;
}

/** Called only by the installed app integration. Nothing is read from the clipboard. */
export function receiveShare(open: (text: string) => void): () => void {
  if (!("serviceWorker" in navigator)) return () => {};
  const worker = registerShare().catch(() => null);
  const key = /^#texto=([a-f0-9-]{36})$/.exec(location.hash);
  if (!key) return () => {};
  history.replaceState(history.state, "", location.pathname + location.search);
  const channel = new MessageChannel();
  let stopped = false;
  const timer = setTimeout(() => finish(""), 4_000);
  function stop() {
    stopped = true;
    clearTimeout(timer);
    channel.port1.close();
  }
  function finish(text: string) {
    if (stopped) return;
    stop();
    open(text);
  }
  channel.port1.onmessage = (event) => finish(event.data);
  void worker.then((active) => {
    if (stopped) return;
    if (active) active.postMessage({ type: "recoger-texto", id: key[1] }, [channel.port2]);
    else finish("");
  }).catch(() => finish(""));
  return stop;
}
