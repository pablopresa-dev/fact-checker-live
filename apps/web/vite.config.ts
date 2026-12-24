import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { APP_NAME } from "./src/name.ts";

// LAN=1 serves over HTTPS on the local network, so a phone on the same Wi-Fi can use the microphone
// (browsers only allow getUserMedia on https or localhost). Accept the self-signed certificate once.
const lan = process.env.LAN === "1";
const api = `http://127.0.0.1:${process.env.SERVER_PORT ?? 8787}`;

const manifest = JSON.stringify(
  {
    name: APP_NAME,
    short_name: APP_NAME,
    description: "Escucha la discusión y pone los datos.",
    lang: "es",
    start_url: "/",
    display: "standalone",
    background_color: "#F3F4F2",
    theme_color: "#F3F4F2",
    // Android: «Compartir» from another app. The service worker takes it, and it never reaches the server.
    share_target: { action: "/compartir-texto", method: "POST", enctype: "multipart/form-data", params: { text: "text", url: "url" } },
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  },
  null,
  2,
);

/** Writes the name of the app where React does not reach: the title of the page and the manifest. */
const appName: Plugin = {
  name: "app-name",
  transformIndexHtml: (html) => html.replaceAll("%APP_NAME%", APP_NAME),
  configureServer(server) {
    server.middlewares.use("/manifest.webmanifest", (_, res) => {
      res.setHeader("Content-Type", "application/manifest+json");
      res.end(manifest);
    });
  },
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "manifest.webmanifest", source: manifest });
  },
};

export default defineConfig({
  plugins: [react(), appName, ...(lan ? [basicSsl()] : [])],
  server: {
    host: lan ? true : "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": api,
      "/ws": { target: api.replace("http", "ws"), ws: true },
    },
  },
});
