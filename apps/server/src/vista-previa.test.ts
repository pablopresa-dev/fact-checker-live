import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const file = (path: string) => readFileSync(new URL("../../../" + path, import.meta.url));
const html = file("apps/web/index.html").toString("utf8");
const head = html.slice(0, html.indexOf("</head>"));
const tags = new Map([...head.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)" \/>/g)].map(([, key, value]) => [key!, value!]));

const title = "%APP_NAME%: escucha la discusión y pone los datos";
const description = "Comprueba lo que se dice en persona, en una llamada o en un texto y enseña las fuentes. Se abre en el navegador, sin crear cuenta.";
const alt = "«La Muralla China se ve a simple vista desde la Luna.» De hecho: falso. Escucha la discusión y pone los datos.";
const image = "https://dehecho.vercel.app/vista-previa.png";

test("index.html lleva escritas las etiquetas de la vista previa", () => {
  const expected = {
    description,
    "og:type": "website",
    "og:site_name": "%APP_NAME%",
    "og:locale": "es_ES",
    "og:url": "https://dehecho.vercel.app/",
    "og:title": title,
    "og:description": description,
    "og:image": image,
    "og:image:type": "image/png",
    "og:image:width": "1200",
    "og:image:height": "630",
    "og:image:alt": alt,
    "twitter:card": "summary_large_image",
    "twitter:title": title,
    "twitter:description": description,
    "twitter:image": image,
    "twitter:image:alt": alt,
  };
  for (const [key, value] of Object.entries(expected)) assert.equal(tags.get(key), value, key);
});

test("la imagen de la vista previa existe, mide 1200x630 y pesa menos de 5 MB", () => {
  for (const key of ["og:image", "twitter:image"]) {
    const url = tags.get(key)!;
    assert.match(url, /^https:\/\//, key);
    const png = file("apps/web/public" + new URL(url).pathname);
    assert.equal(png.toString("latin1", 0, 8), "\x89PNG\r\n\x1a\n", key);
    assert.equal(png.toString("latin1", 12, 16), "IHDR", key);
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], key);
    assert.ok(png.length < 5 * 1024 * 1024, key);
  }
});

test("Vercel sirve la imagen de la vista previa en lugar de index.html", () => {
  const { rewrites } = JSON.parse(file("vercel.json").toString("utf8")) as { rewrites: { source: string }[] };
  for (const { source } of rewrites) assert.ok(!new RegExp(`^${source}$`).test("/vista-previa.png"), source);
});
