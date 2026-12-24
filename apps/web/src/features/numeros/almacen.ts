import { leerTodo, type SavedSession } from "./datos";

/** Where the saved conversations live. Every method rejects when the device does not allow it. */
export interface Almacen {
  listar(): Promise<{ sesiones: SavedSession[]; ilegibles: number }>;
  tiene(id: string): Promise<boolean>;
  /** Replaces the one with the same id. */
  guardar(s: SavedSession): Promise<void>;
  borrar(id: string): Promise<void>;
  /** Also what this version cannot read. */
  borrarTodo(): Promise<void>;
  /** Tells which conversation was deleted; without id, all of them. */
  alBorrar(listener: (id?: string) => void): () => void;
}

function avisos() {
  const listeners = new Set<(id?: string) => void>();
  return {
    avisar: (id?: string) => listeners.forEach((l) => l(id)),
    alBorrar: (l: (id?: string) => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}

const DB = "en-numeros";
const STORE = "conversaciones";

function abrir(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Reading `indexedDB` itself throws in some private windows: inside the promise, that is a rejection too.
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("blocked"));
  });
}

async function usar<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await abrir();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      // On `complete`, not on the request: only then is it on the device.
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? request.error);
    });
  } finally {
    db.close();
  }
}

function crearLocal(): Almacen {
  const { avisar, alBorrar } = avisos();
  return {
    listar: async () => leerTodo(await usar<unknown[]>("readonly", (s) => s.getAll())),
    tiene: async (id) => (await usar("readonly", (s) => s.count(id))) > 0,
    guardar: async (session) => void (await usar("readwrite", (s) => s.put(session))),
    borrar: async (id) => {
      await usar("readwrite", (s) => s.delete(id));
      avisar(id);
    },
    borrarTodo: async () => {
      await usar("readwrite", (s) => s.clear());
      avisar();
    },
    alBorrar,
  };
}

export const almacenLocal = crearLocal();

/** For the sample page and the tests: nothing reaches the device. */
export function almacenEnMemoria(initial: SavedSession[] = []): Almacen {
  const { avisar, alBorrar } = avisos();
  const saved = new Map<string, unknown>(initial.map((s) => [s.id, s]));
  return {
    listar: async () => leerTodo([...saved.values()]),
    tiene: async (id) => saved.has(id),
    guardar: async (s) => void saved.set(s.id, s),
    borrar: async (id) => {
      saved.delete(id);
      avisar(id);
    },
    borrarTodo: async () => {
      saved.clear();
      avisar();
    },
    alBorrar,
  };
}

// ---------- «Guardar siempre» ----------

const KEY = "guardarResultados";
const listeners = new Set<() => void>();
/** Only when the browser keeps no settings: it lasts as long as the page. */
let enMemoria = false;

/** Off unless somebody turned it on. */
export function leerSiempre(): boolean {
  try {
    return localStorage.getItem(KEY) === "siempre";
  } catch {
    return enMemoria;
  }
}

export function ponerSiempre(on: boolean): void {
  enMemoria = on;
  try {
    if (on) localStorage.setItem(KEY, "siempre");
    else localStorage.removeItem(KEY);
  } catch {
    // `enMemoria` has it.
  }
  listeners.forEach((l) => l());
}

export function alCambiarSiempre(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
