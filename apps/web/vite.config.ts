import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";

// LAN=1 serves over HTTPS on the local network, so a phone on the same Wi-Fi can use the microphone
// (browsers only allow getUserMedia on https or localhost). Accept the self-signed certificate once.
const lan = process.env.LAN === "1";
const api = `http://127.0.0.1:${process.env.SERVER_PORT ?? 8787}`;

export default defineConfig({
  plugins: [react(), ...(lan ? [basicSsl()] : [])],
  server: {
    host: lan ? true : "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": api,
      "/ws": { target: api.replace("http", "ws"), ws: true },
    },
  },
});
