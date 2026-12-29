import { onActivated, onBeforeUnmount, onDeactivated, ref, watch, type Ref } from 'vue';
import {
  useDocumentVisibility,
  useElementSize,
  useEventListener,
  useIntersectionObserver,
  usePreferredReducedMotion,
} from '@vueuse/core';
import { amountsHidden } from '@magermoney/ui';
import type { Oklch } from '@/shared/scene/colour';
import { canDrawScene, whenIdle } from '@/shared/scene';
import { useDark } from '@/shared/theme';
import type { VesselScene, VesselMove } from '../scene';
import { FIGURE } from './vessel-geometry';
import { borrowScene, claimPour, returnScene, type SceneHolder } from './vessel-loan';

/** How long the glass may stand empty for the scene that is to fill it, ms. */
const PATIENCE = 700;
/** So a glass that waits does not wait for a busy page as well. */
const SOON = 200;

export interface VesselLook {
  level: number;
  charges: number;
  /** Names of the tokens. */
  water: string;
  ahead: string;
}

/** A colour of the page as the shader needs it; null when the browser writes it in some other way. */
function token(element: Element, name: string): Oklch | null {
  const text = getComputedStyle(element).getPropertyValue(name);
  const [, l, percent, c, h] =
    /oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*\)/.exec(text) ?? [];
  if (!l) return null;
  return { l: Number(l) / (percent ? 100 : 1), c: Number(c), h: Number(h) };
}

/**
 * The lit vessel in the place of the flat one: asked for once the page is
 * quiet, awake only while it may be seen. No WebGL, no network, data saving, a
 * lost context: the flat drawing stays or comes back, from the same numbers.
 */
export function useVesselScene(host: Ref<HTMLElement | null>, look: () => VesselLook) {
  const { width } = useElementSize(host);
  const dark = useDark();
  const motion = usePreferredReducedMotion();
  const visibility = useDocumentVisibility();
  const onScreen = ref(false);
  /* The last word counts: a vessel that left and came back within a frame is reported in one go. */
  useIntersectionObserver(host, (entries) => {
    onScreen.value = entries.at(-1)?.isIntersecting ?? false;
  });

  /** Whether the scene has drawn its first frame here. */
  const lit = ref(false);
  const still = () => motion.value === 'reduce' || amountsHidden();
  /** The glass stands empty for the scene to fill. A scene that is late is not waited for. */
  const empty = ref(!still() && canDrawScene() && claimPour());
  const patience = empty.value ? window.setTimeout(() => (empty.value = false), PATIENCE) : 0;

  let scene: VesselScene | null = null;
  let left = false;
  /** Out of the document, alive: the lock is shut, and the picture is nobody's to see (`App.vue`). */
  let away = false;
  /** Wiped, and waiting for the next numbers. */
  let blank = false;
  let cancelIdle: (() => void) | undefined;
  const holder: SceneHolder = { onTaken: () => drop() };

  function show(move: VesselMove): boolean {
    const element = host.value;
    if (!scene || !element) return false;
    const { level, charges, water, ahead } = look();
    const colours = [token(element, water), token(element, ahead)] as const;
    if (!colours[0] || !colours[1]) return false;
    scene.show(
      { level, charges, water: colours[0], ahead: colours[1], dark: dark.value, glass: FIGURE },
      still() ? 'rest' : move,
    );
    return true;
  }
  function fit() {
    if (width.value > 0) scene?.resize(width.value, FIGURE.height, window.devicePixelRatio);
  }
  /** Straight onto the canvas, without waiting for a frame that may be a long way off. */
  function paint() {
    if (!away) scene?.draw();
  }
  function tend() {
    scene?.setAwake(!away && onScreen.value && visibility.value === 'visible');
  }
  /** Back to the flat drawing; the scene is lost, or someone else's now. */
  function drop() {
    lit.value = false;
    if (!scene) return;
    scene.onLost = null;
    scene.onRestored = null;
    scene.canvas.remove();
    scene = null;
  }

  async function light() {
    if (scene || left || !host.value) return;
    const ready = await borrowScene(holder);
    if (left || !ready || !host.value) return;
    scene = ready;
    scene.onLost = () => (lit.value = false);
    /* Drawn before the swap, so the drawing never gives way to an empty canvas. */
    scene.onRestored = () => {
      fit();
      if (!show('rest')) return;
      paint();
      lit.value = true;
    };
    host.value.prepend(scene.canvas);
    const pour = empty.value;
    empty.value = false;
    /* Taken away while no vessel had it: the drawing stays until the browser gives it back. */
    if (scene.lost) return tend();
    fit();
    if (!show(pour ? 'pour' : 'rest')) {
      returnScene(holder);
      scene = null;
      return;
    }
    paint();
    tend();
    lit.value = true;
  }

  watch(
    () => onScreen.value && width.value > 0,
    (ready) => {
      if (!ready || scene || !canDrawScene()) return;
      cancelIdle?.();
      cancelIdle = whenIdle(() => void light(), empty.value ? SOON : undefined);
    },
  );
  watch([onScreen, visibility], tend);
  /* A canvas of another size is an empty one until it is drawn. */
  watch(width, () => {
    if (!scene || width.value === 0) return;
    fit();
    paint();
  });
  watch(
    [look, dark],
    () => {
      if (show('settle') && (blank || still())) paint();
      blank = false;
    },
    { deep: true },
  );
  /* Turned on while something is still on its way: it is where it was going. */
  watch(motion, () => {
    if (show('rest')) paint();
  });
  /*
   * Hidden is hidden from the next frame on: nothing of the amounts may be seen
   * settling. What is to be there instead comes with the next render, before
   * that frame, and until then there is nothing.
   */
  watch(
    amountsHidden,
    () => {
      empty.value = false;
      scene?.clear();
      blank = true;
    },
    { flush: 'sync' },
  );
  /* No observer is waited for: it speaks a frame later, and until then the scene would go on. */
  onDeactivated(() => {
    away = true;
    empty.value = false;
    tend();
    scene?.clear();
  });
  onActivated(() => {
    if (!away) return;
    away = false;
    fit();
    show('rest');
    paint();
    tend();
  });
  onBeforeUnmount(() => {
    left = true;
    clearTimeout(patience);
    cancelIdle?.();
    returnScene(holder);
    scene = null;
  });

  /* A finger on the glass stirs it, and nothing else: the page still scrolls from here. */
  let from: number | null = null;
  const stir = (event: PointerEvent, force: number) => {
    if (!scene || !lit.value || still() || !host.value) return;
    const box = host.value.getBoundingClientRect();
    const at = (event.clientX - box.left - FIGURE.pad) / (box.width - 2 * FIGURE.pad);
    from = event.clientX;
    scene.splash(Math.min(1, Math.max(0, at)), force);
  };
  useEventListener(host, 'pointerdown', (event) => stir(event, 85), { passive: true });
  useEventListener(
    host,
    'pointermove',
    (event) => {
      if (from !== null && Math.abs(event.clientX - from) > 6) stir(event, 30);
    },
    { passive: true },
  );
  for (const end of ['pointerup', 'pointercancel', 'pointerleave'] as const)
    useEventListener(host, end, () => (from = null), { passive: true });

  return { lit, empty };
}
