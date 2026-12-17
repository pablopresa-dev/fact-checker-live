// Address rules only: nothing here touches a page or the network.

export const DEFAULT_APP = "http://127.0.0.1:8795/";
/** A meeting is offered again after this time: recurring meetings reuse their address. */
const REMEMBER_MS = 12 * 60 * 60 * 1000;

const id = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

/** Each service: the exact hosts it uses, and how to tell a meeting page. `find` returns the meeting's id. */
export const SERVICES = {
  meet: {
    name: "Google Meet",
    hosts: ["meet.google.com"],
    find: (url) => /^\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?$/.exec(url.pathname)?.[1],
  },
  zoom: {
    name: "Zoom en el navegador",
    hosts: ["app.zoom.us", "zoom.us"],
    find: (url) => {
      const m = /^\/wc\/(?:(?:join|start)\/(\d{9,11})|(\d{9,11})(?:\/(?:join|start))?)\/?$/.exec(url.pathname);
      return m?.[1] ?? m?.[2];
    },
  },
  teams: {
    name: "Microsoft Teams en el navegador",
    hosts: ["teams.microsoft.com", "teams.live.com", "teams.cloud.microsoft"],
    find: (url) => {
      const { pathname, hash, searchParams } = url;
      const inApp = /^\/(?:v2\/?)?$/.test(pathname);
      // An invitation link, or the same link inside the web application (after the #).
      const link = /^\/(?:l\/meetup-join\/([^/?]+)|meet\/(\d+))/.exec(inApp ? hash.slice(1) : pathname);
      if (link) return id(link[1] ?? link[2]);
      if (/^\/light-meetings\/launch\/?$/.test(pathname)) return searchParams.get("coords") ?? "invitado";
      if (inApp && searchParams.get("meetingjoin") === "true") return "enlace";
      return undefined;
    },
  },
};

export const originsOf = (service) => SERVICES[service].hosts.map((host) => `https://${host}/*`);

/** The meeting at this address, or undefined. Hosts are compared whole, so lookalikes never match. */
export function meetingAt(address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.port) return undefined;
  for (const [service, { hosts, find }] of Object.entries(SERVICES)) {
    if (!hosts.includes(url.hostname)) continue;
    const meeting = find(url);
    return meeting ? { service, key: `${service}:${meeting}` } : undefined;
  }
  return undefined;
}

/** Meetings already offered, without the old ones. `offered` is a list of [key, time]. */
export const recent = (offered, now) => offered.filter(([, at]) => now - at < REMEMBER_MS);

/**
 * The application's address as typed by the person, or undefined if it is not allowed.
 * Anything after the path is dropped: it could carry an invitation code.
 */
export function appAddress(text) {
  let url;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return undefined;
  if (url.username || url.password) return undefined;
  return url.origin + url.pathname;
}

/** The only thing ever added to the address. It never depends on the meeting. */
export const startAddress = (app) => `${app}?inicio=llamada`;

/** Permission needed to find the application's tab when it runs on this computer. */
export function appOrigins(app) {
  const { protocol, hostname } = new URL(app);
  return protocol === "http:" ? [`http://${hostname}/*`] : [];
}
