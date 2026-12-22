"use strict";

// SortableJS glue for the layout editor. The DOM is rebuilt from the draft after every drop, so handlers
// only report the intended model change and never rely on Sortable's DOM mutations.
const MfdEditorDnd = (() => {
  // Share of a card's width/height on each side that still counts as "between" cards; the rest combines.
  const edge = .25;

  function create(handlers) {
    let instances = [], libraryInstances = [], pageInstance = null;
    let combineTarget = null, dragging = null;

    const base = {
      animation: 150,
      forceFallback: true,
      fallbackOnBody: true,
      fallbackTolerance: 4,
      delay: 180,
      delayOnTouchOnly: true,
      touchStartThreshold: 6,
      filter: "button, input, select, textarea, a, .card-toolbar",
      preventOnFilter: false,
      ghostClass: "sortable-ghost",
      chosenClass: "sortable-chosen",
      dragClass: "sortable-drag",
      scroll: true,
      bubbleScroll: true,
      // Only the outer edges of a card reorder; its centre is reserved for combining.
      invertSwap: true,
      invertedSwapThreshold: edge * 2
    };

    function clearTarget() {
      combineTarget?.classList.remove("combine-target");
      combineTarget = null;
    }
    // Pointer position decides combining: the inner box of a top-level card merges, the edges reorder.
    function track(event) {
      if (!dragging) return;
      const point = event.touches?.[0] ?? event;
      const below = document.elementFromPoint?.(point.clientX, point.clientY);
      const card = below?.closest?.("#custom-cards > [data-tile-id]");
      let next = null;
      if (card && card !== dragging.item && !card.classList.contains("sortable-ghost") &&
          !(card.dataset.widget === "combined" && dragging.widget !== "combined" && below.closest(".combined-components"))) {
        const rect = card.getBoundingClientRect();
        const x = (point.clientX - rect.left) / rect.width, y = (point.clientY - rect.top) / rect.height;
        if (x > edge && x < 1 - edge && y > edge && y < 1 - edge) next = card;
      }
      if (next === combineTarget) return;
      clearTarget();
      if (next) {
        combineTarget = next;
        next.classList.add("combine-target");
      }
    }
    function begin(item, fromLibrary, trackPointer = true) {
      dragging = { item, widget: item.dataset.widget ?? item.dataset.libraryWidget ?? "" };
      document.body.classList.add("editor-dragging");
      if (fromLibrary) document.body.classList.add("dragging-from-library");
      if (trackPointer) {
        document.addEventListener("pointermove", track, true);
        document.addEventListener("touchmove", track, { capture: true, passive: true });
        document.addEventListener("mousemove", track, true);
      }
      handlers.dragStart?.();
    }
    function finish() {
      const target = combineTarget?.dataset.tileId ?? null;
      clearTarget();
      dragging = null;
      document.body.classList.remove("editor-dragging", "dragging-from-library");
      document.removeEventListener("pointermove", track, true);
      document.removeEventListener("touchmove", track, true);
      document.removeEventListener("mousemove", track, true);
      return target;
    }
    // Sortable still runs its own drop cleanup after onEnd; the model update and re-render wait for it.
    const later = callback => Promise.resolve().then(callback);
    const settle = callback => later(() => {
      try { callback(); }
      finally { handlers.dragEnd?.(); }
    });
    // Sortable swaps with a card in another row as soon as the pointer enters it, which would make the
    // centre unreachable. Top-level cards therefore only reorder from their side edges (or any edge when
    // they fill the row); the rest of the card is left for combining.
    function allowMove(event) {
      if (combineTarget) return false;
      const related = event.related, point = event.originalEvent?.touches?.[0] ?? event.originalEvent;
      if (!related?.matches?.("#custom-cards > [data-tile-id]") || point?.clientX == null) return undefined;
      const rect = related.getBoundingClientRect();
      const x = (point.clientX - rect.left) / rect.width, y = (point.clientY - rect.top) / rect.height;
      if (y < 0 || y > 1) return undefined;
      // The pointer's side decides before/after; Sortable's own row heuristics flip-flop with mixed sizes.
      if (x <= edge || x >= 1 - edge) return x > .5 ? 1 : -1;
      const fullRow = rect.width >= related.parentElement.clientWidth * .75;
      return fullRow && (y <= edge || y >= 1 - edge) ? (y > .5 ? 1 : -1) : false;
    }
    const parentOf = list => list?.dataset.parentId || null;
    // Counted from the DOM: library placeholders do not match the list's draggable selector, so Sortable's
    // own draggable index is wrong for them.
    function indexOf(event) {
      let index = 0;
      for (let node = event.item.previousElementSibling; node; node = node.previousElementSibling)
        if (node.dataset?.tileId) index++;
      return index;
    }

    function destroy(list) {
      for (const instance of list.splice(0)) instance.destroy?.();
    }
    function layoutEnd(event) {
      const target = finish();
      const id = event.item.dataset.tileId;
      const parent = parentOf(event.to), index = indexOf(event);
      const moved = event.to !== event.from || event.oldDraggableIndex !== index;
      settle(() => {
        if (target) handlers.combine(id, target);
        else if (moved) handlers.move(id, parent, index);
        else handlers.cancel?.();
      });
    }
    function bindLayout(grid, groups) {
      destroy(instances);
      if (typeof Sortable === "undefined" || !grid) return;
      const disabled = !!handlers.disabled?.();
      instances.push(Sortable.create(grid, {
        ...base,
        disabled,
        group: { name: "tiles", pull: true, put: true },
        draggable: ">[data-tile-id]",
        onStart: event => begin(event.item, false),
        onMove: allowMove,
        onEnd: layoutEnd
      }));
      for (const list of groups) instances.push(Sortable.create(list, {
        ...base,
        disabled,
        group: { name: "tiles", pull: true, put: (_to, _from, item) => item.dataset.widget !== "combined" &&
          item.dataset.libraryWidget !== "combined" },
        draggable: "[data-tile-id]",
        onStart: event => begin(event.item, false),
        onMove: allowMove,
        onEnd: layoutEnd
      }));
    }
    function bindLibrary(lists) {
      destroy(libraryInstances);
      if (typeof Sortable === "undefined") return;
      const disabled = !!handlers.disabled?.();
      for (const list of lists) libraryInstances.push(Sortable.create(list, {
        ...base,
        disabled,
        sort: false,
        group: { name: "tiles", pull: "clone", put: false },
        draggable: ".library-item",
        filter: "button, input, select, a, summary, .preset-fields",
        onStart: event => begin(event.item, true),
        onMove: allowMove,
        onEnd: event => {
          const target = finish();
          const key = event.item.dataset.libraryKey;
          const landed = event.to !== event.from;
          const parent = parentOf(event.to), index = indexOf(event);
          if (landed) event.item.remove();
          settle(() => {
            if (target) handlers.addOnto(key, target);
            else if (landed) handlers.add(key, parent, index);
            else handlers.cancel?.();
          });
        }
      }));
    }
    function bindPages(nav) {
      pageInstance?.destroy?.();
      pageInstance = null;
      if (typeof Sortable === "undefined" || !nav) return;
      pageInstance = Sortable.create(nav, {
        ...base,
        disabled: !!handlers.disabled?.(),
        direction: "horizontal",
        filter: "input, select",
        onStart: event => begin(event.item, false, false),
        onEnd: event => {
          const from = event.oldIndex, to = event.newIndex;
          finish();
          settle(() => from !== to ? handlers.movePage(from, to) : handlers.cancel?.());
        }
      });
    }
    function unbind() {
      destroy(instances);
      destroy(libraryInstances);
      pageInstance?.destroy?.();
      pageInstance = null;
      finish();
    }
    function disable(flag) {
      for (const instance of [...instances, ...libraryInstances, pageInstance].filter(Boolean))
        instance.option?.("disabled", flag);
    }
    return { bindLayout, bindLibrary, bindPages, unbind, disable, active: () => !!dragging };
  }
  return { create };
})();
