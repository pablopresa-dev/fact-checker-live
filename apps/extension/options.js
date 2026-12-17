import { DEFAULT_APP, SERVICES, appAddress, appOrigins, originsOf } from "./meetings.js";

const input = document.getElementById("app");
const status = document.getElementById("status");
const boxes = new Map();

const stored = await chrome.storage.local.get("app");
let app = appAddress(stored.app ?? "") ?? DEFAULT_APP;
input.value = app;

/** The boxes always show the browser's real permissions. */
async function refresh() {
  for (const [service, box] of boxes) box.checked = await chrome.permissions.contains({ origins: originsOf(service) });
}

for (const [service, { name }] of Object.entries(SERVICES)) {
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  // The request must be the first thing after the click, or the browser refuses it.
  box.addEventListener("change", async () => {
    const origins = originsOf(service);
    if (box.checked) {
      const ok = await chrome.permissions.request({ origins: [...origins, ...appOrigins(app)] }).catch(() => false);
      status.textContent = ok ? `Aviso activado en ${name}.` : `Sin ese permiso no puedo avisarte en ${name}.`;
    } else {
      await chrome.permissions.remove({ origins });
      status.textContent = `Aviso apagado en ${name}.`;
    }
    await refresh();
  });
  boxes.set(service, box);
  label.append(box, name);
  document.getElementById("services").append(label);
}
await refresh();
chrome.permissions.onAdded.addListener(refresh);
chrome.permissions.onRemoved.addListener(refresh);

document.getElementById("address").addEventListener("submit", async (e) => {
  e.preventDefault();
  const next = appAddress(input.value);
  input.setAttribute("aria-invalid", String(!next));
  if (!next) {
    status.textContent = "Esa dirección no vale. Usa https://, o http:// solo con localhost o 127.0.0.1.";
    input.focus();
    return;
  }
  app = next;
  input.value = next;
  const origins = appOrigins(next);
  const asked = origins.length ? chrome.permissions.request({ origins }).catch(() => false) : undefined;
  await chrome.storage.local.set({ app: next });
  status.textContent = (await asked) === false ? "Dirección guardada. Sin el permiso, se abrirá una pestaña nueva cada vez." : "Dirección guardada.";
});
