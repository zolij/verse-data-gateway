"use strict";

// Searchable library of templates, telemetry fields and game controls. Items are drag sources (see
// MfdEditorDnd.bindLibrary) and also have a "+" button so touch and keyboard users never need to drag.
const MfdEditorLibrary = (() => {
  const tabs = ["templates", "fields", "controls"];

  function create(ctx) {
    const { $, node, readable, label, actionLabel } = ctx;
    const { presets, presetFields } = MfdPresets;
    let tab = "templates";

    function item(key, widget, title, details, addLabel) {
      const element = node("div", "library-item");
      element.dataset.libraryKey = key;
      element.dataset.libraryWidget = widget;
      const body = node("div", "library-item-body");
      body.append(node("strong", "", title), ...details);
      const add = node("button", "library-add", "+");
      add.type = "button";
      add.title = addLabel;
      add.setAttribute("aria-label", addLabel);
      add.disabled = ctx.state().busy;
      add.addEventListener("click", () => ctx.add(key));
      const grip = node("span", "grip", "⋮⋮");
      grip.setAttribute("aria-hidden", "true");
      element.append(grip, body, add);
      return element;
    }
    function templates(query, shared) {
      const matches = [];
      for (const [index, preset] of presets.entries()) {
        const needed = [...presetFields(preset), ...(preset.requires ?? [])];
        if (query && !(preset.label + " " + preset.description + " " + preset.actions.join(" ") + " " +
            needed.flat().join(" ")).toLowerCase().includes(query)) continue;
        const count = needed.filter(([path]) => shared.has(path)).length;
        const readiness = node("small", "readiness" + (count < needed.length ? " partial" : ""),
          count + " / " + needed.length + " fields shared on PC");
        const details = node("details", "preset-details");
        const summary = node("summary", "", "Fields and setup");
        summary.setAttribute("aria-label", "Fields and setup for " + preset.label);
        const list = node("ul", "preset-fields");
        for (const [path, name] of needed) {
          const entry = node("li", shared.has(path) ? "shared" : "not-shared");
          entry.append(node("span", "preset-field-name", name + (shared.has(path) ? " / Shared" : " / Not shared")),
            node("code", "", path));
          list.append(entry);
        }
        details.append(summary, list);
        if (preset.requires?.length) details.append(node("p", "library-note",
          "Additional fields may be needed for derived values or seat context."));
        if (preset.actions.length) details.append(node("p", "library-note", "Controls depend on the game and may not change the displayed state."));
        matches.push(item("preset:" + index, "combined", preset.label,
          [node("small", "", preset.description), readiness, details], "Add template " + preset.label));
      }
      return matches;
    }
    function fields(query) {
      const { catalog } = ctx.state();
      const sections = new Map();
      for (const field of [...catalog].sort((a, b) => a.path.localeCompare(b.path))) {
        if (query && !(field.path + " " + label(field.path)).toLowerCase().includes(query)) continue;
        const root = field.path.split(".")[0];
        if (!sections.has(root)) sections.set(root, []);
        sections.get(root).push(item("field:" + field.path, field.repeated ? "list" : "value", label(field.path),
          [node("small", "", field.path)], "Add field " + label(field.path)));
      }
      return sections;
    }
    function controls(query) {
      const { actionLibrary } = ctx.state();
      const matches = [];
      for (const action of [...actionLibrary].sort((a, b) => (a.category + a.action_name).localeCompare(b.category + b.action_name))) {
        if (query && !(action.category + " " + action.action_name + " " + actionLabel(action.action_name)).toLowerCase().includes(query)) continue;
        const element = item("action:" + action.action_name, "action", actionLabel(action.action_name),
          [node("small", "", readable(action.category) + (!action.enabled ? " / Enable matching field on PC" : ""))],
          "Add control " + actionLabel(action.action_name));
        if (!action.enabled) element.classList.add("disabled-hint");
        matches.push(element);
      }
      return matches;
    }
    function group(title, items) {
      const section = node("section", "library-group");
      if (title) section.append(node("h3", "", title));
      const list = node("div", "library-list");
      list.append(...items);
      section.append(list);
      return { section, list };
    }

    function renderTarget() {
      const target = ctx.target();
      const element = $("library-target");
      element.replaceChildren();
      if (target) element.append("Adding into ", node("strong", "", target), ". Templates go after it.");
      else element.append("New items go ", node("strong", "", ctx.state().selection ? "after the selected card" : "to the end of the page"), ".");
    }
    // Returns the drop source lists so the caller can bind drag and drop to the fresh DOM.
    function render() {
      const state = ctx.state();
      const query = $("field-search").value.toLowerCase().trim();
      const shared = new Set(state.catalog.map(field => field.path));
      const results = { templates: templates(query, shared), fields: fields(query), controls: controls(query) };
      const counts = {
        templates: results.templates.length,
        fields: [...results.fields.values()].reduce((sum, items) => sum + items.length, 0),
        controls: results.controls.length
      };
      for (const name of tabs) {
        const button = $("library-tab-" + name);
        button.setAttribute("aria-selected", String(name === tab));
        button.replaceChildren(readable(name), node("span", "count", String(counts[name])));
      }
      const container = $("library-results");
      container.replaceChildren();
      const lists = [];
      const notes = [];
      if (tab === "templates") {
        const { section, list } = group("", results.templates);
        lists.push(list);
        container.append(section);
        if (!counts.templates) notes.push("No matching templates.");
      } else if (tab === "fields") {
        if (state.fieldCatalogError) notes.push("Field catalog unavailable: " + state.fieldCatalogError);
        for (const [root, items] of results.fields) {
          const { section, list } = group(readable(root), items);
          lists.push(list);
          container.append(section);
        }
        if (!counts.fields && !state.fieldCatalogError)
          notes.push(state.catalog.length ? "No matching fields." : "Enable shared fields in gateway settings, then restart collection.");
      } else {
        if (state.libraryError) notes.push("Action library: " + state.libraryError);
        if (state.actionError) notes.push("Live controls unavailable: " + state.actionError + " / Known controls remain available for editing.");
        const { section, list } = group("", results.controls);
        lists.push(list);
        container.append(section);
        if (!counts.controls) notes.push(query ? "No matching controls." : "No game controls are known yet.");
      }
      const elsewhere = tabs.filter(name => name !== tab && counts[name]);
      if (query && !counts[tab] && elsewhere.length)
        notes.push("Found in " + elsewhere.map(name => readable(name) + " (" + counts[name] + ")").join(", ") + ".");
      container.prepend(...notes.map(text => node("p", "library-empty", text)));
      renderTarget();
      return lists;
    }
    function select(name) {
      if (tabs.includes(name)) tab = name;
    }
    return { render, renderTarget, select, tab: () => tab };
  }
  return { create };
})();
