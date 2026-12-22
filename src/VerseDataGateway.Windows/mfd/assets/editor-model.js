"use strict";

// Pure draft operations for the layout editor. Positions are list indexes: a page's tile order is its layout.
const MfdEditorModel = (() => {
  const sizes = ["mini", "compact", "normal", "wide", "large", "extra-wide", "full"];
  const sizeNames = { mini: "Mini", compact: "Compact", normal: "Normal", wide: "Wide", large: "Large", "extra-wide": "Extra wide", full: "Full" };
  const cells = { mini: [1, 1], compact: [2, 1], normal: [2, 2], wide: [4, 2], large: [4, 4], "extra-wide": [6, 2], full: [8, 2] };
  const limits = { pages: 16, tiles: 64, components: 16 };
  const clone = value => JSON.parse(JSON.stringify(value));
  const clamp = (value, minimum, maximum) => Math.min(Math.max(value, minimum), maximum);

  function locate(page, id) {
    for (const [index, tile] of page.tiles.entries()) {
      if (tile.id === id) return { tile, parent: null, list: page.tiles, index };
      if (tile.widget === "combined")
        for (const [childIndex, child] of tile.components.entries())
          if (child.id === id) return { tile: child, parent: tile, list: tile.components, index: childIndex };
    }
    return null;
  }
  function required(page, id) {
    const found = locate(page, id);
    if (!found) throw new Error("This card no longer exists.");
    return found;
  }
  function container(page, parentId) {
    if (!parentId) return { list: page.tiles, max: limits.tiles, parent: null };
    const parent = page.tiles.find(tile => tile.id === parentId && tile.widget === "combined");
    if (!parent) throw new Error("The combined card no longer exists.");
    return { list: parent.components, max: limits.components, parent };
  }
  function capacity(target, adding = 1) {
    if (target.list.length + adding <= target.max) return;
    throw new Error(target.parent
      ? "A combined card can hold at most " + limits.components + " items."
      : "A page can hold at most " + limits.tiles + " cards.");
  }
  function nestable(tile, target) {
    if (target.parent && tile.widget === "combined") throw new Error("Combined cards cannot be placed inside another combined card.");
  }
  // The gateway rejects empty combined cards, so a group disappears with its last item.
  function prune(page, parent) {
    if (parent && !parent.components.length) page.tiles.splice(page.tiles.indexOf(parent), 1);
  }
  const groupSize = size => sizes.indexOf(size) >= sizes.indexOf("wide") ? size : "wide";
  const newGroup = (id, label, size, components) =>
    ({ id, field: "", label, widget: "combined", size, decimals: 2, format: "auto", rules: [], components });

  function insert(page, tile, parentId = null, index = Infinity) {
    const target = container(page, parentId);
    nestable(tile, target);
    capacity(target);
    target.list.splice(clamp(index, 0, target.list.length), 0, tile);
    return tile;
  }
  // `index` is the final position in the destination list, matching drag-and-drop semantics.
  function move(page, id, parentId = null, index = Infinity) {
    const source = required(page, id);
    if (parentId === id) throw new Error("A card cannot be placed inside itself.");
    const target = container(page, parentId);
    nestable(source.tile, target);
    if (target.list !== source.list) capacity(target);
    source.list.splice(source.index, 1);
    target.list.splice(clamp(index, 0, target.list.length), 0, source.tile);
    prune(page, source.parent);
    return source.tile;
  }
  function shift(page, id, delta) {
    const source = required(page, id);
    const next = source.index + delta;
    if (next < 0 || next >= source.list.length) return false;
    source.list.splice(source.index, 1);
    source.list.splice(next, 0, source.tile);
    return true;
  }
  // Dropping a card onto another one groups them; dropping onto a combined card (or its item) adds to it.
  function combine(page, sourceId, targetId, makeId) {
    if (sourceId === targetId) return null;
    const source = required(page, sourceId);
    const target = required(page, targetId);
    const group = target.parent ?? (target.tile.widget === "combined" ? target.tile : null);
    if (group === source.tile) return group;
    if (group) {
      if (source.parent === group) return group;
      if (source.tile.widget === "combined") {
        capacity({ list: group.components, max: limits.components, parent: group }, source.tile.components.length);
        group.components.push(...source.tile.components);
        page.tiles.splice(page.tiles.indexOf(source.tile), 1);
        return group;
      }
      capacity({ list: group.components, max: limits.components, parent: group });
      source.list.splice(source.index, 1);
      group.components.push(source.tile);
      prune(page, source.parent);
      return group;
    }
    if (source.tile.widget === "combined") {
      capacity({ list: source.tile.components, max: limits.components, parent: source.tile });
      page.tiles.splice(target.index, 1);
      source.tile.components.unshift(target.tile);
      return source.tile;
    }
    source.list.splice(source.index, 1);
    prune(page, source.parent);
    const created = newGroup(makeId(), target.tile.label, groupSize(target.tile.size), [target.tile, source.tile]);
    page.tiles[page.tiles.indexOf(target.tile)] = created;
    return created;
  }
  function group(page, id, makeId) {
    const source = required(page, id);
    if (source.parent || source.tile.widget === "combined") throw new Error("Only a standalone card can start a combined card.");
    const created = newGroup(makeId(), source.tile.label, groupSize(source.tile.size), [source.tile]);
    page.tiles[source.index] = created;
    return created;
  }
  function ungroup(page, id) {
    const source = required(page, id);
    if (source.tile.widget !== "combined") throw new Error("Only combined cards can be split.");
    capacity({ list: page.tiles, max: limits.tiles, parent: null }, source.tile.components.length - 1);
    page.tiles.splice(source.index, 1, ...source.tile.components);
    return source.tile.components;
  }
  function remove(page, id) {
    const source = required(page, id);
    source.list.splice(source.index, 1);
    prune(page, source.parent);
    return source.tile;
  }
  function duplicate(page, id, makeId) {
    const source = required(page, id);
    capacity({ list: source.list, max: source.parent ? limits.components : limits.tiles, parent: source.parent });
    const copy = clone(source.tile);
    copy.id = makeId();
    for (const component of copy.components ?? []) component.id = makeId();
    source.list.splice(source.index + 1, 0, copy);
    return copy;
  }
  function resize(page, id, size) {
    if (!sizes.includes(size)) throw new Error("Unknown card size.");
    required(page, id).tile.size = size;
  }
  const step = (size, delta) => sizes[clamp(sizes.indexOf(size) + delta, 0, sizes.length - 1)];

  function addPage(profile, makeId) {
    if (profile.pages.length >= limits.pages) throw new Error("A display can have at most " + limits.pages + " pages.");
    const page = { id: makeId(), name: "Page " + (profile.pages.length + 1), tiles: [], trigger_events: [] };
    profile.pages.push(page);
    return page;
  }
  function duplicatePage(profile, id, makeId) {
    if (profile.pages.length >= limits.pages) throw new Error("A display can have at most " + limits.pages + " pages.");
    const index = profile.pages.findIndex(page => page.id === id);
    if (index < 0) throw new Error("This page no longer exists.");
    const copy = clone(profile.pages[index]);
    copy.id = makeId();
    copy.name = (copy.name + " copy").slice(0, 80);
    copy.trigger_events = [];
    for (const tile of copy.tiles) {
      tile.id = makeId();
      for (const component of tile.components ?? []) component.id = makeId();
    }
    profile.pages.splice(index + 1, 0, copy);
    return copy;
  }
  function movePage(profile, from, to) {
    if (from < 0 || from >= profile.pages.length) return false;
    const [page] = profile.pages.splice(from, 1);
    profile.pages.splice(clamp(to, 0, profile.pages.length), 0, page);
    return from !== to;
  }
  function removePage(profile, id) {
    if (profile.pages.length <= 1) throw new Error("A display needs at least one page.");
    const index = profile.pages.findIndex(page => page.id === id);
    if (index < 0) throw new Error("This page no longer exists.");
    profile.pages.splice(index, 1);
    return profile.pages[Math.min(index, profile.pages.length - 1)];
  }

  function history(limit = 100) {
    let past = [], future = [];
    return {
      record(state) {
        past.push(JSON.stringify(state));
        if (past.length > limit) past.shift();
        future = [];
      },
      undo(current) {
        if (!past.length) return null;
        future.push(JSON.stringify(current));
        return JSON.parse(past.pop());
      },
      redo(current) {
        if (!future.length) return null;
        past.push(JSON.stringify(current));
        return JSON.parse(future.pop());
      },
      clear() { past = []; future = []; },
      get canUndo() { return past.length > 0; },
      get canRedo() { return future.length > 0; }
    };
  }

  return { sizes, sizeNames, cells, limits, locate, insert, move, shift, combine, group, ungroup, remove, duplicate,
    resize, step, addPage, duplicatePage, movePage, removePage, history };
})();
