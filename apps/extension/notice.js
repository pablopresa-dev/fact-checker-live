/**
 * Runs inside the meeting page, so it must not use anything from outside the function.
 * It only adds the notice: it never reads the page.
 */
export function showNotice(key) {
  const ID = "es-verdad-aviso";
  const old = document.getElementById(ID);
  if (old?.dataset.key === key) return;
  old?.remove();

  const host = document.createElement("div");
  host.id = ID;
  host.dataset.key = key;
  const root = host.attachShadow({ mode: "closed" });
  // A constructed sheet works under the page's content policy.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host { all: initial; }
    section { position: fixed; z-index: 2147483647; top: 16px; right: 16px; box-sizing: border-box;
      width: min(340px, calc(100vw - 32px)); padding: 20px; border: 1px solid #17191c; border-radius: 20px;
      background: #fff; color: #17191c; font: 15px/1.45 system-ui, sans-serif; }
    p { margin: 0 0 12px; }
    strong { display: block; font-size: 18px; line-height: 1.3; }
    div { display: flex; flex-wrap: wrap; gap: 8px; }
    button { min-height: 44px; padding: 8px 14px; border: 0; border-radius: 12px;
      background: #e7e9e5; color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
    button:hover { background: #cdd1cb; }
    button.main { background: #17191c; color: #f3f4f2; font-weight: 700; }
    button.main:hover { background: #3a3c3f; }
    button:focus-visible { outline: 3px solid #1f45d1; outline-offset: 2px; }
  `);
  root.adoptedStyleSheets = [sheet];

  const box = document.createElement("section");
  box.lang = "es";
  box.setAttribute("aria-label", "De hecho: aviso de reunión");
  const text = document.createElement("p");
  text.setAttribute("role", "status");
  const buttons = document.createElement("div");
  const send = (action) => chrome.runtime.sendMessage({ action, key }).catch(() => {});
  const answer = (action) => {
    clearTimeout(timer);
    host.remove();
    void send(action);
  };
  for (const [action, label] of [["open", "Abrir De hecho"], ["later", "Ahora no"], ["never", "No avisar en este sitio"]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    if (action === "open") button.className = "main";
    button.addEventListener("click", (e) => e.isTrusted && answer(action));
    buttons.append(button);
  }
  box.addEventListener("keydown", (e) => {
    e.stopPropagation(); // The meeting's own shortcuts must not react to keys pressed here.
    if (e.key === "Escape") answer("later");
  });
  box.append(text, buttons);
  root.append(box);
  // First in the page, so that the Tab key reaches it soon. The focus is never moved.
  document.body.prepend(host);

  // Screen readers only announce what changes after the status exists.
  setTimeout(() => {
    const title = document.createElement("strong");
    title.textContent = "¿Estás en una reunión?";
    text.append(title, "Puedes abrir De hecho para comprobar lo que se diga. Todavía no escucha nada.");
  }, 100);
  // Some services redirect at once. Only a notice that stayed on screen counts as shown.
  const timer = setTimeout(() => void send("shown"), 2000);
}
