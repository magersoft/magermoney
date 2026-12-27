/**
 * One WebGL context for the whole app, lent to one stage at a time.
 *
 * A browser keeps only a handful of contexts alive and takes the oldest away
 * without asking, and building one costs tens of milliseconds on a phone. So
 * the engine is made once, on the first stage that wants it, and its canvas
 * moves from screen to screen. The stage that asked last holds it; the one that
 * held it goes back to its flat drawing.
 *
 * The engine is imported here and nowhere else, dynamically, which is what
 * keeps Three.js out of the entry chunk.
 */
import type { ReliefEngine } from './engine';

export interface EngineHolder {
  /** Another stage took the engine. */
  onTaken: () => void;
}

let engine: ReliefEngine | null = null;
let making: Promise<ReliefEngine | null> | null = null;
let holder: EngineHolder | null = null;

/** Whether it is worth fetching the scene at all, asked before a byte of it is. */
export function canDrawScene(): boolean {
  if (typeof WebGL2RenderingContext === 'undefined') return false;
  const connection = (navigator as { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData !== true;
}

async function make(): Promise<ReliefEngine | null> {
  const { ReliefEngine: Engine } = await import('./engine');
  return Engine.create();
}

/**
 * Fetches and builds the engine ahead of the screen that needs it at once. A
 * failure is not remembered: the chunk may be there once the network is.
 */
export function prepareEngine(): Promise<ReliefEngine | null> {
  if (engine) return Promise.resolve(engine);
  if (!canDrawScene()) return Promise.resolve(null);
  making ??= make()
    .catch(() => null)
    .then((made) => {
      engine = made;
      making = null;
      return made;
    });
  return making;
}

/** The engine, for this holder alone, or `null` when there will be none. */
export async function borrowEngine(asker: EngineHolder): Promise<ReliefEngine | null> {
  if (holder !== asker) holder?.onTaken();
  holder = asker;
  const ready = await prepareEngine();
  /* Someone else asked while this one waited, or this one left. */
  if (!ready || holder !== asker) return null;
  ready.clear();
  return ready;
}

export function returnEngine(asker: EngineHolder): void {
  if (holder !== asker) return;
  holder = null;
  if (!engine) return;
  engine.clear();
  engine.onLost = null;
  engine.onRestored = null;
  engine.canvas.remove();
}
