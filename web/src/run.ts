import type { Ops } from './worker';

/** Runs heavy work in a worker. Cancelling ends the worker; the caller's data stays untouched. */
let worker: Worker | null = null;
let abort: (() => void) | null = null;

export class Cancelled extends Error {}

export function run<K extends keyof Ops>(op: K, args: Parameters<Ops[K]>[0]): Promise<ReturnType<Ops[K]>> {
  if (abort) return Promise.reject(new Cancelled());
  const w = (worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
  return new Promise<ReturnType<Ops[K]>>((resolve, reject) => {
    const kill = () => { w.terminate(); worker = null; };
    abort = () => { kill(); reject(new Cancelled()); };
    w.onmessage = (e) => (e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.ok));
    w.onerror = () => { kill(); reject(new Error('Das hat nicht geklappt. Vermutlich ist das Modell zu groß. Es ist unverändert.')); };
    w.postMessage({ op, args });
  }).finally(() => { abort = null; });
}
export const cancel = () => abort?.();
