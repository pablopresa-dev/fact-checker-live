// No cache, persistence or fetch fallback. Each share belongs to one navigation.
const pending = new Map();

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "POST") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname !== "/compartir-texto") return;

  const id = crypto.randomUUID();
  const received = request.formData().then((form) => {
    const text = form.get("text");
    const url = form.get("url");
    return typeof text === "string" && text.trim() ? text : typeof url === "string" ? url : "";
  }).catch(() => "");

  // Keep the worker alive only until collection or expiry. The fragment
  // contains an opaque, single-use key and never travels to the server.
  event.waitUntil(new Promise((resolve) => {
    const forget = () => {
      pending.delete(id);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(forget, 60_000);
    pending.set(id, { received, forget, expires: Date.now() + 60_000 });
  }));
  event.respondWith(Response.redirect(self.location.origin + "/#texto=" + id, 303));
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "recoger-texto" || !event.ports[0]) return;
  const share = pending.get(event.data.id);
  share?.forget();
  const value = share && Date.now() < share.expires ? share.received : Promise.resolve("");
  event.waitUntil(value.then((text) => event.ports[0].postMessage(text)));
});
