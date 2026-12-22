"use strict";

// Side panel (bottom sheet on phones) that edits the selected card live. Without a selection the static
// page settings in index.html are shown instead.
const MfdEditorInspector = (() => {
  const formats = [
    ["auto", "Automatic / field meaning"],
    ["number", "Raw value / no percentage"],
    ["speed_kmh", "Speed / m/s to km/h"],
    ["percent_fraction", "Percentage / 0-1 ratio"],
    ["percent", "Percentage / 0-100 value"],
    ["percent_max", "Percentage / current divided by max"]
  ];
  const widgets = [["value", "Value"], ["status", "Status indicator"], ["list", "List"]];
  const kinds = { value: "VALUE", status: "STATUS", list: "LIST", action: "GAME CONTROL", combined: "COMBINED CARD" };

  function create(ctx) {
    const { $, node, readable, label, actionLabel } = ctx;
    const model = MfdEditorModel;
    let renderedFor = null;

    const current = () => {
      const { page, selection } = ctx.state();
      return page && selection ? model.locate(page, selection) : null;
    };
    // Changes the selected tile; `live` edits keep the panel DOM (and focus) intact while typing.
    function change(id, mutate, live = null) {
      ctx.edit(page => {
        const found = model.locate(page, id);
        if (!found) throw new Error("This card no longer exists.");
        mutate(found.tile, found, page);
      }, live ? { key: live + ":" + id, panels: false } : {});
    }
    function control(element, name) {
      element.dataset.control = name;
      return element;
    }
    function labelled(text, element) {
      const wrapper = node("label", "", text);
      wrapper.append(element);
      return wrapper;
    }
    function select(name, options, value, onChange) {
      const element = control(node("select"), name);
      for (const [optionValue, text, disabled] of options) {
        const option = new Option(text, optionValue);
        option.disabled = !!disabled;
        element.append(option);
      }
      element.value = value;
      element.addEventListener("change", () => onChange(element.value));
      return element;
    }
    function button(text, title, onClick, className = "") {
      const element = node("button", className, text);
      element.type = "button";
      element.title = title;
      element.setAttribute("aria-label", title);
      element.addEventListener("click", onClick);
      return element;
    }
    function section(title, ...children) {
      const element = node("div", "inspector-group");
      element.append(node("h3", "", title), ...children);
      return element;
    }

    function fieldSettings(tile, id) {
      const { catalog } = ctx.state();
      const field = catalog.find(item => item.path === tile.field);
      const options = catalog.map(item => [item.path, label(item.path) + " / " + item.path]);
      if (tile.field && !field) options.push([tile.field, tile.field + " (not selected on PC)"]);
      const fieldSelect = select("field", options, tile.field, path => change(id, item => {
        const next = catalog.find(entry => entry.path === path);
        if (item.label === label(item.field)) item.label = label(path);
        item.field = path;
        if (next?.repeated) item.widget = "list";
        else if (next && item.widget === "list") item.widget = "value";
        if (next && item.format && !["auto", "number"].includes(item.format) &&
            (!next.numeric || item.format === "percent_max" && !next.maximum_field ||
              item.format === "speed_kmh" && path !== "vehicle.state.flight.instruments.speed")) item.format = "auto";
        if (item.widget !== "status") item.rules = [];
      }));
      const repeated = field?.repeated ?? tile.widget === "list";
      const widgetSelect = select("widget", widgets.map(([value, text]) =>
        [value, text, repeated ? value !== "list" : value === "list"]), tile.widget, widget => change(id, item => {
        item.widget = widget;
        if (widget !== "status") item.rules = [];
      }));
      const formatSelect = select("format", formats.map(([value, text]) => [value, text,
        value === "speed_kmh" && tile.field !== "vehicle.state.flight.instruments.speed" || !!field && (
          !["auto", "number"].includes(value) && !field.numeric || value === "percent_max" && !field.maximum_field)]),
      tile.format ?? "auto", format => change(id, item => { item.format = format; }));
      const decimals = control(node("input"), "decimals");
      decimals.type = "number";
      decimals.min = "0";
      decimals.max = "6";
      decimals.value = String(tile.decimals);
      decimals.addEventListener("input", () => {
        const value = Number.parseInt(decimals.value, 10);
        if (Number.isInteger(value)) change(id, item => { item.decimals = Math.min(Math.max(value, 0), 6); }, "decimals");
      });
      const chosen = tile.format ?? "auto";
      const mode = chosen === "auto" ? field?.display_format ?? "number" : chosen;
      const note = node("p", "library-note", mode === "percent_max"
        ? "Percentage needs a positive, matching " + (field?.maximum_field ?? "maximum field") + ". Enable that field in PC settings too."
        : mode === "percent_fraction" ? "A raw value of 0.75 is displayed as 75%."
        : mode === "percent" ? "A raw value of 75 is displayed as 75%."
        : mode === "speed_kmh" ? "Speed from the game is converted from m/s to km/h."
        : mode === "timestamp_utc" ? "Unix milliseconds are displayed as a date and time in UTC."
        : "Values are displayed without percentage scaling. Status rules always match raw values.");
      const row = node("div", "field-row");
      row.append(labelled("FORMAT", formatSelect), labelled("DECIMALS", decimals));
      const parts = [labelled("TELEMETRY FIELD", fieldSelect), labelled("DISPLAY AS", widgetSelect), row, note];
      if (tile.widget === "status") parts.push(rules(tile, id));
      return section("Data", ...parts);
    }
    function rules(tile, id) {
      const list = node("div", "rule-list");
      for (const [index, rule] of tile.rules.entries()) {
        const row = node("div", "status-rule");
        for (const [name, placeholder, maximum] of [["value", "Raw value", 128], ["label", "Display label", 80]]) {
          const input = control(node("input"), "rule-" + name + "-" + index);
          input.value = rule[name];
          input.maxLength = maximum;
          input.placeholder = placeholder;
          input.dataset.rule = name;
          input.setAttribute("aria-label", name === "value" ? "Status raw value" : "Status label");
          input.addEventListener("input", () => change(id, item => { item.rules[index][name] = input.value; }, "rule-" + name + index));
          row.append(input);
        }
        const color = select("rule-color-" + index, ctx.colors.map(value => [value, readable(value)]), rule.color,
          value => change(id, item => { item.rules[index].color = value; }));
        color.setAttribute("aria-label", "Status color");
        row.append(color, button("Remove", "Remove status rule " + (index + 1), () =>
          change(id, item => { item.rules.splice(index, 1); })));
        list.append(row);
      }
      const add = button("Add status rule", "Add status rule", () => change(id, item => {
        if (item.rules.length >= 32) throw new Error("At most 32 status rules are allowed.");
        item.rules.push({ value: "", label: "", color: "green" });
      }));
      add.dataset.control = "add-rule";
      return section("Status rules",
        node("p", "library-note", "Exact raw values, e.g. true, false or VEHICLE_MASTER_MODE_SCM. Unknown values keep their own text."),
        list, add);
    }
    function actionSettings(tile, id) {
      const { actionLibrary } = ctx.state();
      const options = actionLibrary.map(action => [action.action_name, actionLabel(action.action_name) + " / " + readable(action.category)]);
      if (tile.action && !actionLibrary.some(item => item.action_name === tile.action))
        options.push([tile.action, tile.action + " (unavailable)"]);
      const actionSelect = select("action", options, tile.action ?? "", name => change(id, item => {
        if (item.label === actionLabel(item.action)) item.label = actionLabel(name).slice(0, 80);
        item.action = name;
        if (!actionLibrary.find(entry => entry.action_name === name)?.holdable) delete item.hold_ms;
      }));
      const parts = [labelled("GAME CONTROL", actionSelect)];
      const action = actionLibrary.find(item => item.action_name === tile.action);
      if (action?.holdable || tile.hold_ms != null && !action) {
        const hold = control(node("input"), "hold");
        hold.type = "number";
        hold.min = "1";
        hold.max = "5000";
        hold.placeholder = "Press once";
        hold.value = tile.hold_ms == null ? "" : String(tile.hold_ms);
        hold.addEventListener("input", () => {
          const value = Number.parseInt(hold.value, 10);
          change(id, item => {
            if (!hold.value) delete item.hold_ms;
            else if (Number.isInteger(value)) item.hold_ms = Math.min(Math.max(value, 1), 5000);
          }, "hold");
        });
        parts.push(labelled("HOLD DURATION (MS, OPTIONAL)", hold));
      }
      parts.push(node("p", "library-note", "A hold runs for the selected duration; releasing the screen does not cancel it. A command may still execute if its response is lost."));
      return section("Control", ...parts);
    }
    function glyph(size) {
      const [columns, rows] = model.cells[size];
      const element = node("span", "size-glyph");
      element.setAttribute("aria-hidden", "true");
      for (let row = 0; row < 4; row++)
        for (let column = 0; column < 8; column++)
          element.append(node("i", row < rows && column < columns ? "on" : ""));
      return element;
    }
    function sizes(tile, id) {
      const picker = node("fieldset", "size-picker");
      picker.append(node("legend", "", "SIZE"));
      for (const size of model.sizes) {
        const [columns, rows] = model.cells[size];
        const option = button("", model.sizeNames[size] + " (" + columns + " × " + rows + ")",
          () => change(id, item => { item.size = size; }), "size-option");
        option.dataset.control = "size-" + size;
        option.dataset.size = size;
        option.setAttribute("aria-pressed", String(tile.size === size));
        option.append(glyph(size), model.sizeNames[size]);
        picker.append(option);
      }
      return picker;
    }
    function arrange(found, id) {
      const { page } = ctx.state();
      const { tile, parent, list, index } = found;
      const parts = [];
      const order = node("div", "inline-actions");
      const earlier = button("← Earlier", "Move " + tile.label + " earlier", () => ctx.edit(next => model.shift(next, id, -1)));
      const later = button("Later →", "Move " + tile.label + " later", () => ctx.edit(next => model.shift(next, id, 1)));
      earlier.disabled = index === 0;
      later.disabled = index === list.length - 1;
      earlier.dataset.control = "earlier";
      later.dataset.control = "later";
      order.append(earlier, later);
      parts.push(order);
      const structure = node("div", "inline-actions");
      if (parent) structure.append(button("Move out of group", "Move " + tile.label + " out of " + parent.label,
        () => ctx.edit(next => model.move(next, id, null, next.tiles.indexOf(parent) + 1))));
      else if (tile.widget === "combined") structure.append(button("Split into cards", "Split " + tile.label + " into separate cards",
        () => ctx.edit(next => { ctx.setSelection(model.ungroup(next, id)[0]?.id ?? null); })));
      else structure.append(button("Make combined card", "Start a combined card with " + tile.label,
        () => ctx.edit(next => { ctx.setSelection(model.group(next, id, ctx.uuid).id); })));
      const targets = tile.widget === "combined" ? [] : page.tiles.filter(item => item.widget === "combined" && item !== parent);
      if (targets.length) {
        const into = select("move-into", [["", "Move into combined card…"], ...targets.map(item => [item.id, item.label])], "",
          group => { if (group) ctx.edit(next => model.move(next, id, group)); });
        into.setAttribute("aria-label", "Move " + tile.label + " into a combined card");
        structure.append(into);
      }
      parts.push(structure);
      return section("Arrange", ...parts);
    }

    function render() {
      const { busy, selection } = ctx.state();
      const found = current();
      $("page-settings").hidden = !!found;
      const container = $("tile-settings");
      container.hidden = !found;
      if (!found) {
        container.replaceChildren();
        renderedFor = null;
        return;
      }
      const focused = document.activeElement?.dataset?.control;
      const { tile, parent } = found;
      const id = tile.id;
      const header = node("div", "panel-header");
      const heading = node("div");
      const title = node("h2", "", tile.label);
      title.id = "tile-settings-title";
      heading.append(node("span", "section-index", parent ? "INSIDE " + parent.label.toUpperCase() : "CARD SETTINGS"), title);
      const close = button("✕", "Close card settings", () => ctx.close(), "tool-button panel-close");
      header.append(heading, close);
      const fieldset = node("fieldset", "inspector-fieldset");
      fieldset.disabled = busy;
      const name = control(node("input"), "label");
      name.maxLength = 80;
      name.required = true;
      name.value = tile.label;
      name.addEventListener("input", () => {
        title.textContent = name.value;
        change(id, item => { item.label = name.value; }, "label");
      });
      fieldset.append(node("span", "kind-badge", kinds[tile.widget] ?? tile.widget.toUpperCase()), labelled("LABEL", name));
      if (!parent) fieldset.append(sizes(tile, id));
      if (tile.widget === "combined") {
        const layout = select("layout", [["", "Default"], ["vertical", "Vertical"], ["horizontal", "Horizontal / wrap"]],
          tile.layout ?? "", value => change(id, item => {
            if (value) item.layout = value;
            else delete item.layout;
          }));
        fieldset.append(labelled("ITEM LAYOUT", layout));
        const items = node("ul", "component-list");
        for (const component of tile.components) {
          const entry = node("li");
          const open = button("", "Edit " + component.label, () => ctx.select(component.id));
          open.append(component.label + " ", node("span", "", kinds[component.widget] ?? component.widget));
          entry.append(open);
          items.append(entry);
        }
        fieldset.append(section("Items (" + tile.components.length + ")", items,
          node("p", "library-note", "Drag items inside the card to reorder them, or drop more cards onto it.")));
      } else if (tile.widget === "action") fieldset.append(actionSettings(tile, id));
      else fieldset.append(fieldSettings(tile, id));
      fieldset.append(arrange(found, id));
      const footer = node("div", "inline-actions");
      footer.append(
        button("Duplicate", "Duplicate " + tile.label, () => ctx.edit(page => { ctx.setSelection(model.duplicate(page, id, ctx.uuid).id); })),
        button("Remove", "Remove " + tile.label, () => ctx.remove(id), "danger-button"));
      fieldset.append(footer);
      container.replaceChildren(header, fieldset);
      renderedFor = selection;
      if (focused) container.querySelector?.('[data-control="' + focused + '"]')?.focus?.();
    }
    return { render, rendered: () => renderedFor };
  }
  return { create };
})();
