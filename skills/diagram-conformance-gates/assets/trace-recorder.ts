// Records calls for sequence contracts, from tests: wrap each boundary the diagram draws, run the scenario,
// and every method call is appended to a JSONL trace the gate reads.
//
//   const trace = recorder(".traces/checkout.jsonl", "checkout", "pays by card");
//   const auth = trace.wrap(realAuth, "API", "Auth");      // auth.verify(t) records API->>Auth: verify
//   trace.call("Client", "API", "POST /checkout");          // or record a call by hand
//
// The file is appended to: delete the trace folder before the test run.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, relative } from "node:path";

export function recorder(file: string, scenario: string, run: string) {
  mkdirSync(dirname(file), { recursive: true });
  const call = (from: string, to: string, msg: string) => {
    // The caller's location, two frames up (past call() and the wrapper), for the gate's report.
    const frame = new Error().stack?.split("\n").slice(2).find((l) => !l.includes("trace-recorder"));
    const at = frame?.match(/\(?([^()\s]+):(\d+):\d+\)?\s*$/);
    const where = at ? `${relative(process.cwd(), at[1]!.replace(/^file:\/\//, ""))}:${at[2]}` : undefined;
    appendFileSync(file, JSON.stringify({ scenario, run, from, to, msg, ...(where ? { at: where } : {}) }) + "\n");
  };
  return {
    call,
    /** The same object, with each method call recorded as `from ->> to: method` before it runs. */
    wrap<T extends object>(target: T, from: string, to: string): T {
      return new Proxy(target, {
        get(t, key, receiver) {
          const value = Reflect.get(t, key, receiver);
          if (typeof value !== "function" || typeof key !== "string") return value;
          return (...args: unknown[]) => { call(from, to, key); return value.apply(t, args); };
        },
      });
    },
  };
}
