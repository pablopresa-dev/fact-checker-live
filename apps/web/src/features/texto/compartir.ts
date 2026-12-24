/** Called only by the installed app integration. Nothing is read from the clipboard. */
export function receiveShare(open: (text: string) => void): () => void {
  if (!("serviceWorker" in navigator)) return () => {};
  void navigator.serviceWorker.register("/sw.js").catch(() => {
    // Manual paste still works if this browser disables service workers.
  });
  const key = /^#texto=([a-f0-9-]{36})$/.exec(location.hash);
  if (!key) return () => {};
  history.replaceState(history.state, "", location.pathname + location.search);
  const channel = new MessageChannel();
  const timer = setTimeout(() => finish(""), 4_000);
  function stop() {
    clearTimeout(timer);
    channel.port1.close();
  }
  function finish(text: string) {
    stop();
    open(text);
  }
  channel.port1.onmessage = (event) => finish(event.data);
  const worker = navigator.serviceWorker.controller;
  if (worker) worker.postMessage({ type: "recoger-texto", id: key[1] }, [channel.port2]);
  else finish("");
  return stop;
}
