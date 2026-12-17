import { DEFAULT_APP, SERVICES, appAddress, appOrigins, meetingAt, originsOf, recent, startAddress } from "./meetings.js";
import { showNotice } from "./notice.js";

// The browser's own permission is the only switch: without it, a service's addresses are never seen.

async function offered() {
  const { offered = [] } = await chrome.storage.session.get("offered");
  return recent(offered, Date.now());
}

/** Kept in memory only, until the browser closes or 12 hours pass. */
async function remember(key) {
  const list = (await offered()).filter(([k]) => k !== key);
  await chrome.storage.session.set({ offered: [...list, [key, Date.now()]] });
}

async function offer(tabId, address) {
  const meeting = meetingAt(address);
  if (!meeting) return;
  if (!(await chrome.permissions.contains({ origins: originsOf(meeting.service) }))) return;
  if ((await offered()).some(([key]) => key === meeting.key)) return;
  // The page may be gone by now.
  await chrome.scripting.executeScript({ target: { tabId }, func: showNotice, args: [meeting.key] }).catch(() => {});
}

/** The application's tab. Only possible when it runs on this computer and the person allowed it. */
async function findApp(app) {
  const origins = appOrigins(app);
  if (!origins.length || !(await chrome.permissions.contains({ origins }))) return undefined;
  const tabs = await chrome.tabs.query({ url: origins });
  return tabs.find((tab) => tab.url && appAddress(tab.url) === app);
}

async function openApp() {
  const stored = await chrome.storage.local.get("app");
  const app = appAddress(stored.app ?? "") ?? DEFAULT_APP;
  const tab = await findApp(app);
  if (!tab) return void (await chrome.tabs.create({ url: startAddress(app) }));
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  // Tell the page instead of reloading it: a reload would end a session in progress.
  const told = !tab.discarded && (await chrome.scripting
    .executeScript({ target: { tabId: tab.id }, func: () => void window.dispatchEvent(new Event("inicio-llamada")) })
    .then(() => true, () => false));
  // Asleep or showing an error: there is no session to lose.
  if (!told) await chrome.tabs.update(tab.id, { url: startAddress(app) });
}

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.url) return offer(tabId, change.url);
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id || !sender.tab) return;
  const { action, key } = message;
  const service = String(key).split(":")[0];
  if (!Object.hasOwn(SERVICES, service)) return;
  void remember(key);
  if (action === "open") void openApp();
  if (action === "never") void chrome.permissions.remove({ origins: originsOf(service) });
});

chrome.action.onClicked.addListener(() => openApp());

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") void chrome.runtime.openOptionsPage();
});
