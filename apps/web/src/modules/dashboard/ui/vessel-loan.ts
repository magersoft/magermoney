/**
 * One WebGL context for the vessel, kept between the visits to Home: a browser
 * has few of them, and Home is opened many times a day. The canvas goes to the
 * vessel that asked last. The scene is imported here and nowhere else,
 * dynamically, which is what keeps it out of the entry chunk.
 */
import { canDrawScene } from '@/shared/scene';
import type { VesselScene } from '../scene';

export interface SceneHolder {
  /** Another vessel took the scene. */
  onTaken: () => void;
}

let scene: VesselScene | null = null;
let making: Promise<VesselScene | null> | null = null;
let holder: SceneHolder | null = null;

/** A failure is not remembered: the file may be there once the network is. */
function prepare(): Promise<VesselScene | null> {
  if (scene) return Promise.resolve(scene);
  if (!canDrawScene()) return Promise.resolve(null);
  making ??= import('../scene')
    .then((m) => m.VesselScene.create())
    .catch(() => null)
    .then((made) => {
      scene = made;
      making = null;
      return made;
    });
  return making;
}

export async function borrowScene(asker: SceneHolder): Promise<VesselScene | null> {
  if (holder !== asker) holder?.onTaken();
  holder = asker;
  const ready = await prepare();
  /* Someone else asked while this one waited, or this one left. */
  if (!ready || holder !== asker) return null;
  ready.clear();
  return ready;
}

export function returnScene(asker: SceneHolder): void {
  if (holder !== asker) return;
  holder = null;
  if (!scene) return;
  scene.setAwake(false);
  scene.clear();
  scene.onLost = null;
  scene.onRestored = null;
  scene.canvas.remove();
}

/**
 * The glass is filled once, after a cold start: Home is opened many times a
 * day, and the second time the same pouring is in the way.
 */
let poured = false;
export function claimPour(): boolean {
  if (poured) return false;
  poured = true;
  return true;
}
