export class Timeout extends Error {
  override name = "TimeoutError";
}

/** Runs a call with its own deadline on top of an outer abort signal; on timeout it rejects and aborts the call. */
export async function withDeadline<T>(ms: number, outer: AbortSignal, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController();
  let onAbort = () => {};
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    // Rejects by itself, so that a call that ignores the signal does not keep its slot.
    onAbort = () => {
      ctl.abort(outer.reason);
      reject(outer.reason);
    };
    if (outer.aborted) return onAbort();
    outer.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => {
      const err = new Timeout(`sin respuesta en ${ms / 1000} s`);
      ctl.abort(err);
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([call(ctl.signal), deadline]);
  } finally {
    clearTimeout(timer);
    outer.removeEventListener("abort", onAbort);
  }
}
