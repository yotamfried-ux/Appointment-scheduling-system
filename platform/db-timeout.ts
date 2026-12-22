import { AsyncLocalStorage } from "node:async_hooks";

// Every call to the database gets a deadline. Without one a frozen database turns every page and every API call into an endless spinner (OPS-03).
// When a deadline passes (or the connection is refused) the request is marked, so the API layer can answer 503 "try again" instead of a misleading 500 or a hang.
export const DB_TIMEOUT_MS = Number(process.env.DB_TIMEOUT_MS) || 8000;

type Scope = { unavailable: boolean; calls: number; ms: number };
const requestScope = new AsyncLocalStorage<Scope>();

export const runInDbScope = <T>(fn: () => Promise<T>) => requestScope.run({ unavailable: false, calls: 0, ms: 0 }, fn);
/** How many calls this request made to the database and how long it waited for them in total (for the Server-Timing header). */
export const dbTiming = () => {
  const s = requestScope.getStore();
  return s ? { calls: s.calls, ms: s.ms } : null;
};
export const dbWasUnavailable = () => requestScope.getStore()?.unavailable === true;

export class DbUnavailableError extends Error {
  code = "DB_UNAVAILABLE";
  constructor() {
    super("database unavailable");
    this.name = "DbUnavailableError";
  }
}

/** A failure of the connection, not of the query: PostgreSQL answers a bad query with a five-character SQLSTATE; classes 08 and 57P mean the server is going away. */
const isOutage = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code !== "string" || !/^[0-9A-Z]{5}$/.test(code) || /^(08|57P|53300)/.test(code);
};

/** Runs one piece of database work with a deadline that still honours a caller's own abort signal. `work` must give up when the signal it receives aborts. */
export async function withDbDeadline<T>(work: (signal: AbortSignal) => Promise<T>, caller?: AbortSignal, ms = DB_TIMEOUT_MS): Promise<T> {
  const deadline = AbortSignal.timeout(ms);
  const store = requestScope.getStore();
  const started = performance.now();
  try {
    return await work(caller ? AbortSignal.any([caller, deadline]) : deadline);
  } catch (e) {
    if (caller?.aborted) throw e; // the caller gave up on purpose: not an outage
    if (!deadline.aborted && !isOutage(e)) throw e; // the database answered; the query was refused
    if (store) store.unavailable = true;
    throw new DbUnavailableError();
  } finally {
    if (store) {
      store.calls += 1;
      store.ms += performance.now() - started; // overlapping calls add up: parallel reads show their summed wait, not the wall time
    }
  }
}
