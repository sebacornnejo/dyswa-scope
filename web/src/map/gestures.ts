import type { Map as GlMap } from 'maplibre-gl';
import type { LngLat } from '../contract';

interface Handlers {
  tap: (p: LngLat, touch: boolean) => void;
  hold: (p: LngLat) => void;
  hover: (p: LngLat | null) => void;
}

const HOLD = 500;

/** Toque, pulsación larga y cursor. El arrastre y el zoom quedan en manos de MapLibre. */
export function listenGestures(map: GlMap, on: Handlers): void {
  const area = map.getCanvasContainer();
  const pressed = new Map<number, { x: number; y: number }>();
  let timer = 0;
  let held = false;
  let kind = 'mouse';
  let lastTap = { time: 0, x: 0, y: 0 };

  const place = (e: { clientX: number; clientY: number }): LngLat => {
    const { left, top } = area.getBoundingClientRect();
    return map.unproject([e.clientX - left, e.clientY - top]).toArray();
  };
  const cancel = (): void => {
    window.clearTimeout(timer);
    timer = 0;
  };
  const hold = (e: PointerEvent | MouseEvent): void => {
    cancel();
    if (held) return;
    held = true;
    on.hold(place(e));
  };

  area.addEventListener('pointerdown', (e) => {
    kind = e.pointerType;
    held = false;
    pressed.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cancel();
    if (pressed.size === 1 && e.button === 0) timer = window.setTimeout(() => hold(e), HOLD);
  });
  window.addEventListener('pointermove', (e) => {
    const from = pressed.get(e.pointerId);
    if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > (e.pointerType === 'mouse' ? 3 : 9)) cancel();
  });
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(type, (e) => {
      pressed.delete(e.pointerId);
      cancel();
    });
  }
  area.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // En pantallas táctiles el navegador lo dispara en medio de la pulsación larga, que ya lleva su propio reloj.
    if (kind === 'mouse' || timer) hold(e);
  });
  map.on('movestart', cancel);

  map.on('click', (e) => {
    if (held) return;
    const { x, y } = e.point;
    const time = performance.now();
    // El segundo toque de un doble toque es zoom, no otra consulta.
    const again = time - lastTap.time < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 24;
    lastTap = { time: again ? 0 : time, x, y };
    if (!again) on.tap(e.lngLat.toArray(), kind !== 'mouse');
  });

  area.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' && !e.buttons) on.hover(place(e));
  });
  area.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') on.hover(null);
  });
}
