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
      width: min(340px, calc(100vw - 32px)); padding: 16px; border: 1px solid #475569; border-radius: 14px;
      background: #141c2e; color: #f1f5f9; font: 14px/1.45 system-ui, sans-serif; box-shadow: 0 8px 24px rgb(0 0 0 / .4); }
    p { margin: 0 0 12px; }
    strong { display: block; font-size: 15px; }
    div { display: flex; flex-wrap: wrap; gap: 8px; }
    button { min-height: 36px; padding: 6px 12px; border: 1px solid #64748b; border-radius: 999px;
      background: transparent; color: inherit; font: inherit; cursor: pointer; }
    button.main { border-color: #facc15; background: #facc15; color: #0b0f19; font-weight: 700; }
    button:focus-visible { outline: 3px solid #38bdf8; outline-offset: 2px; }
  `);
  root.adoptedStyleSheets = [sheet];

  const box = document.createElement("section");
  box.lang = "es";
  box.setAttribute("aria-label", "Aviso de ¿Es verdad?");
  const text = document.createElement("p");
  text.setAttribute("role", "status");
  const buttons = document.createElement("div");
  const send = (action) => chrome.runtime.sendMessage({ action, key }).catch(() => {});
  const answer = (action) => {
    clearTimeout(timer);
    host.remove();
    void send(action);
  };
  for (const [action, label] of [["open", "Abrir ¿Es verdad?"], ["later", "Ahora no"], ["never", "No avisar en este sitio"]]) {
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
    text.append(title, "Puedes abrir ¿Es verdad? para comprobar lo que se diga. Todavía no escucha nada.");
  }, 100);
  // Some services redirect at once. Only a notice that stayed on screen counts as shown.
  const timer = setTimeout(() => void send("shown"), 2000);
}
