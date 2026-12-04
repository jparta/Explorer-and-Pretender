// The looping, snapping row of slots, our own code on CSS scroll-snap (D83).
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { carouselOrder } from "./carousel-order.ts";

const SCROLL_SETTLED_AFTER_MS = 120; // this long without a scroll event, and the row has snapped

export function Carousel(props: {
  slotCount: number;
  focusedSlot: number;
  onFocus: (slot: number) => void;
  renderCard: (slot: number) => ReactNode;
}) {
  const { slotCount, focusedSlot, onFocus } = props;
  const rowRef = useRef<HTMLDivElement>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const order = carouselOrder(slotCount, focusedSlot);
  // Beyond each end, a copy of the slot that comes next in the loop, so that it is already
  // there while the row slides towards it. With one or two slots the row doesn't loop.
  const [leftmostSlot, rightmostSlot] = [order[0], order.at(-1)];
  const endCopies =
    slotCount > 2 && leftmostSlot !== undefined && rightmostSlot !== undefined
      ? [
          { slot: rightmostSlot, order: 0 },
          { slot: leftmostSlot, order: slotCount + 1 },
        ]
      : [];

  const cardOf = (slot: number) => rowRef.current?.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
  const cardsAndCopiesOf = (slot: number) => [
    ...(rowRef.current?.querySelectorAll<HTMLElement>(`[data-slot="${slot}"], [data-copy-of="${slot}"]`) ?? []),
  ];
  const centredScrollLeft = (card: HTMLElement, row: HTMLElement) => card.offsetLeft - (row.clientWidth - card.offsetWidth) / 2;

  // After the cards are reordered around a new focus, put it back in the middle at once.
  // Cards move by CSS order, not in the DOM, so each keeps its chat's scroll position.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on a change of focus or count
  useLayoutEffect(() => {
    const centre = () => {
      const row = rowRef.current;
      const card = cardOf(focusedSlot);
      if (row && card) row.scrollTo({ left: centredScrollLeft(card, row), behavior: "instant" });
    };
    centre();
    window.addEventListener("resize", centre);
    return () => window.removeEventListener("resize", centre);
  }, [focusedSlot, slotCount]);

  // Scrolls to a neighbouring slot; the scroll settling then moves the focus.
  const scrollToSlot = (slot: number) => {
    const row = rowRef.current;
    const card = cardOf(slot);
    if (!row || !card) return;
    const left = centredScrollLeft(card, row);
    // Without layout (as in the tests) there is nowhere to scroll to.
    if (Math.abs(left - row.scrollLeft) < 1) onFocus(slot);
    else {
      const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      row.scrollTo({ left, behavior: prefersReducedMotion ? "instant" : "smooth" });
    }
  };

  useEffect(() => {
    const moveByArrowKey = (event: KeyboardEvent) => {
      const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      // With a modifier held it is the browser's shortcut, such as Alt+Left for back.
      if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      scrollToSlot((focusedSlot + step + slotCount) % slotCount);
    };
    window.addEventListener("keydown", moveByArrowKey);
    return () => window.removeEventListener("keydown", moveByArrowKey);
  });

  const focusNearestSlot = () => {
    const row = rowRef.current;
    if (!row) return;
    // The row may also settle on a copy, which stands for its slot.
    const distance = (slot: number) =>
      Math.min(...cardsAndCopiesOf(slot).map((card) => Math.abs(centredScrollLeft(card, row) - row.scrollLeft)));
    const nearest = order.reduce((best, slot) => (distance(slot) < distance(best) ? slot : best), focusedSlot);
    if (nearest !== focusedSlot) {
      onFocus(nearest);
      return;
    }
    // It may have settled on the focused slot's own copy: back to the card itself.
    const card = cardOf(focusedSlot);
    if (card) row.scrollTo({ left: centredScrollLeft(card, row), behavior: "instant" });
  };

  return (
    <div
      ref={rowRef}
      className="carousel"
      onScroll={() => {
        clearTimeout(settleTimer.current);
        settleTimer.current = setTimeout(focusNearestSlot, SCROLL_SETTLED_AFTER_MS);
      }}
    >
      {Array.from({ length: slotCount }, (_, slot) => (
        // A slot's index is its identity (architecture 3).
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <section key={slot} data-slot={slot} data-kind="terminal" className="card" style={{ order: order.indexOf(slot) + 1 }}>
          {props.renderCard(slot)}
          {slot !== focusedSlot && (
            <button type="button" className="show-slot" aria-label="Show this neighbour" onClick={() => scrollToSlot(slot)} />
          )}
        </section>
      ))}
      {endCopies.map((copy) => (
        <section key={`copy-${copy.order}`} data-copy-of={copy.slot} data-kind="terminal" className="card" style={{ order: copy.order }} aria-hidden inert>
          {props.renderCard(copy.slot)}
        </section>
      ))}
    </div>
  );
}
