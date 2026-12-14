import { useCallback, useEffect, useRef, type RefObject } from "react";

const EDGE_ZONE_PX = 90;
const MAX_STEP_PX = 18;

/**
 * Smooth requestAnimationFrame horizontal auto-scroll while dragging near
 * the left/right 90px edges of a horizontally scrollable container.
 */
export function useHorizontalAutoScroll(containerRef: RefObject<HTMLElement | null>) {
  const velocityRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const stop = useCallback(() => {
    velocityRef.current = 0;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const tick = useCallback(() => {
    const el = containerRef.current;
    const v = velocityRef.current;
    if (!el || v === 0) {
      rafRef.current = null;
      return;
    }
    el.scrollLeft += v;
    rafRef.current = requestAnimationFrame(tick);
  }, [containerRef]);

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const distLeft = clientX - rect.left;
      const distRight = rect.right - clientX;

      let nextV = 0;
      if (distLeft >= 0 && distLeft < EDGE_ZONE_PX) {
        nextV = -Math.ceil(((EDGE_ZONE_PX - distLeft) / EDGE_ZONE_PX) * MAX_STEP_PX);
      } else if (distRight >= 0 && distRight < EDGE_ZONE_PX) {
        nextV = Math.ceil(((EDGE_ZONE_PX - distRight) / EDGE_ZONE_PX) * MAX_STEP_PX);
      }

      velocityRef.current = nextV;
      if (nextV !== 0 && rafRef.current === null) {
        rafRef.current = requestAnimationFrame(tick);
      } else if (nextV === 0 && rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    },
    [containerRef, tick],
  );

  useEffect(() => () => stop(), [stop]);

  return { updateFromClientX, stopAutoScroll: stop };
}
