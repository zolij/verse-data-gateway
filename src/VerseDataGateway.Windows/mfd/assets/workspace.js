"use strict";

const MfdWorkspace = (() => {
  const $ = id => document.getElementById(id);
  const limits = { profiles: 32, pages: 16, tiles: 64, components: 16, bytes: 512 * 1024 };
  const colors = ["neutral", "green", "amber", "red", "blue"];
  const { presets, starters, presetActionLabels, presetBooleanLabels, masterField, hudScm, hudNav, powerFields,
    presetFields, groupKind, actionLabel } = MfdPresets;
  const model = MfdEditorModel;
  let getToken, repaint;
  let catalog = [], actions = [], actionLibrary = [], actionError = "", libraryError = "", fieldCatalogError = "", eventCatalogError = "", summaries = [], saved = null, draft = null, pageId = null;
  let actionFeedback = new Map(), actionPending = new Set(), selectedStarter = "flight";
  let cards = new Map(), groups = new Map(), busy = false, polling = false, etag = null, epoch = 0, viewVersion = 0;
  let preference = null;
  let preferenceWarning = "";
  let triggerEvents = [];
  const eventCursor = MfdPageTriggers.createCursor();
  // Editor state: the selected card, open panels and the undo stack of { draft, pageId, selection } snapshots.
  let selection = null, libraryOpen = false, inspectorOpen = false, coalesce = null, toastTimer = null, layoutLists = [];
  let deferredCatalogRender = false, deferredFullRender = false;
  const editHistory = model.history(100);
  let library, inspector, dnd;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function notice(message, error = false) {
    $("workspace-message").textContent = [message, preferenceWarning].filter(Boolean).join(" ");
    $("workspace-message").classList.toggle("error", error || !!preferenceWarning);
    $("editor-error").textContent = error || preferenceWarning ? $("workspace-message").textContent : "";
    $("editor-error").hidden = !$("editor-error").textContent;
  }
  const clone = value => JSON.parse(JSON.stringify(value));
  function uuid() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  const presetTile = preset => MfdPresets.presetTile(preset, uuid);
  function renderStarter() {
    const starter = starters[selectedStarter];
    for (const id of Object.keys(starters))
      $("starter-" + id).setAttribute("aria-pressed", String(id === selectedStarter));
    $("starter-description").textContent = starter.description;
    const chosen = starter.presets.map(name => presets.find(preset => preset.label === name));
    $("starter-contents").textContent = chosen.length ? "Includes: " + chosen.map(item => item.label).join(", ") + "." : "No instruments are added.";
    const shared = new Set(catalog.map(field => field.path));
    const missing = new Map();
    for (const preset of chosen)
      for (const [path, name] of [...presetFields(preset), ...(preset.requires ?? [])])
        if (!shared.has(path)) missing.set(path, name);
    const list = $("starter-missing");
    list.replaceChildren();
    for (const [path, name] of missing)
      list.append(node("li", "", name + " — " + path));
    $("starter-readiness").textContent = missing.size
      ? missing.size + " required or optional fields are not shared on the PC. Add them in gateway settings if needed; values may still be unavailable in game."
      : chosen.length ? "All listed fields are shared on the PC. The game may not provide every value." : "You can add instruments and controls in the editor.";
    $("starter-missing-details").hidden = !missing.size;
  }
  const readable = MfdPresentation.readable;
  function label(path) {
    return path.split(".").filter(part => !["state", "flight", "instruments", "actor", "vehicle"].includes(part))
      .map(readable).join(" / ").slice(0, 80);
  }
  const profile = () => draft ?? saved;
  const page = () => profile()?.pages.find(item => item.id === pageId);
  const dirty = () => draft !== null;
  function canLeave() {
    return !busy && (!dirty() || window.confirm("Discard your unsaved MFD changes? Export your draft first if you want to keep it."));
  }

  async function api(path, options = {}) {
    const requestEpoch = epoch;
    const headers = { Authorization: "Bearer " + getToken(), ...options.headers };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch("/api/mfd/" + path, { ...options, headers, signal: AbortSignal.timeout(15000) });
    if (requestEpoch !== epoch) throw new Error("The display session changed. Retry the operation.");
    if (response.status === 304) return { unchanged: true };
    if (!response.ok) {
      const result = await response.json();
      const error = new Error(result.message ?? "Gateway request failed (" + response.status + ").");
      error.status = response.status;
      throw error;
    }
    return { data: response.status === 204 ? null : await response.json(), etag: response.headers.get("ETag"),
      libraryWarning: response.headers.get("X-Mfd-Action-Library-Error") };
  }
  function controls() {
    const editing = draft !== null;
    MfdFocus.update(!busy && !editing && !!saved, !editing && !!saved);
    $("dashboard").classList.toggle("editing", editing);
    $("dashboard").classList.toggle("inspector-open", editing && inspectorOpen);
    $("editor-bar").hidden = !editing;
    $("editor-library").hidden = !editing || !libraryOpen;
    $("editor-inspector").hidden = !editing;
    $("editor-hint").hidden = !editing;
    $("add-page").hidden = !editing;
    $("library-toggle").setAttribute("aria-expanded", String(editing && libraryOpen));
    $("workspace-message").setAttribute("aria-busy", String(busy));
    for (const button of document.querySelectorAll("#dashboard [data-action]")) button.disabled = busy;
    $("profile-select").disabled = busy;
    $("unpair-button").disabled = busy;
    for (const id of ["edit-profile", "copy-profile", "delete-profile"]) $(id).disabled = busy || !saved || editing;
    $("copy-profile").disabled ||= summaries.length >= limits.profiles;
    $("export-profile").disabled = busy || !profile();
    $("new-profile").disabled = busy || editing || summaries.length >= limits.profiles;
    $("empty-create").disabled = $("new-profile").disabled;
    $("empty-edit").disabled = $("edit-profile").disabled;
    $("import-profile").disabled = busy || editing || summaries.length >= limits.profiles;
    $("add-page").disabled = $("duplicate-page").disabled = busy || (draft?.pages.length ?? 0) >= limits.pages;
    $("delete-page").disabled = busy || (draft?.pages.length ?? 0) <= 1;
    const pageIndex = draft?.pages.findIndex(item => item.id === pageId) ?? -1;
    $("move-page-left").disabled = busy || pageIndex <= 0;
    $("move-page-right").disabled = busy || pageIndex < 0 || pageIndex >= draft.pages.length - 1;
    $("undo-edit").disabled = busy || !editing || !editHistory.canUndo;
    $("redo-edit").disabled = busy || !editing || !editHistory.canRedo;
    $("draft-state").textContent = editHistory.canUndo ? "UNSAVED CHANGES" : saved ? "NO CHANGES" : "NEW / NOT SAVED";
    $("draft-state").classList.toggle("changed", editHistory.canUndo || !saved);
    document.querySelector(".workspace-body").classList.toggle("editing", editing);
    document.querySelector(".workspace-body").classList.toggle("library-open", editing && libraryOpen);
    for (const input of document.querySelectorAll("#editor-bar input, #page-settings input")) input.disabled = busy;
    for (const element of document.querySelectorAll(".card-toolbar button, #library-results button, #page-navigation button"))
      element.disabled = busy;
    const settings = document.querySelector("#tile-settings fieldset");
    if (settings) settings.disabled = busy;
    dnd?.disable(busy);
  }
  async function run(operation) {
    if (busy) return;
    const active = document.activeElement;
    const focusTile = active?.closest?.("[data-tile-id]")?.dataset.tileId;
    const focusLabel = active?.getAttribute?.("aria-label");
    viewVersion++;
    busy = true;
    controls();
    try { await operation(); }
    catch (error) {
      notice(error.message, true);
      if (error.status === 412 && draft) $("conflict-actions").hidden = false;
    } finally {
      busy = false; controls(); repaint?.();
      if (focusTile && focusLabel)
        $("custom-cards").querySelector(`[data-tile-id="${CSS.escape(focusTile)}"] [aria-label="${CSS.escape(focusLabel)}"]`)?.focus();
    }
  }
  function remember() {
    if (!saved || draft) return;
    preference = { profile: saved.id, page: pageId };
    try { localStorage.setItem("mfd-active-view", JSON.stringify(preference)); }
    catch {
      preferenceWarning = "This browser cannot remember the active view. Profiles are still saved on the PC.";
      notice("");
    }
  }
  function renderProfiles() {
    const select = $("profile-select");
    select.replaceChildren(new Option("Choose a profile", ""));
    for (const item of [...summaries].sort((a, b) => a.name.localeCompare(b.name)))
      select.append(new Option(item.name, item.id));
    if (draft && !saved) {
      const unsaved = new Option(draft.name + " (unsaved)", "draft");
      unsaved.disabled = true;
      select.append(unsaved);
    }
    select.value = saved?.id ?? (draft ? "draft" : "");
  }
  function render({ panels = true } = {}) {
    renderProfiles();
    const current = profile();
    if (current && !current.pages.some(item => item.id === pageId)) pageId = current.pages[0].id;
    $("page-navigation").replaceChildren();
    $("page-navigation").dataset.pageCount = String(current?.pages.length ?? 0);
    for (const [index, item] of (current?.pages ?? []).entries()) {
      const button = node("button", "page-button", String(index + 1).padStart(2, "0") + " / " + item.name);
      button.type = "button";
      button.setAttribute("aria-pressed", String(item.id === pageId));
      button.addEventListener("click", () => {
        if (busy || item.id === pageId) return;
        viewVersion++;
        pageId = item.id;
        selection = null;
        coalesce = null;
        render();
        remember();
      });
      $("page-navigation").append(button);
    }
    $("page-title").textContent = page()?.name ?? "Your flight deck";
    $("display-mode").textContent = draft ? "LAYOUT EDITOR / " + (page()?.tiles.length ?? 0) + " OF " + limits.tiles + " CARDS" : "LIVE INSTRUMENTS";
    if (draft) {
      if (document.activeElement !== $("profile-name")) $("profile-name").value = draft.name;
      if (document.activeElement !== $("page-name")) $("page-name").value = page().name;
      $("page-settings-title").textContent = page().name;
    }
    renderTriggers();
    $("empty-display").hidden = !!page()?.tiles.length || !!draft;
    $("empty-display").querySelector("h3").textContent = !current ? "Create your first MFD." : "This page is a blank canvas.";
    $("empty-display").querySelector("p").textContent = !current ? "Choose the data and controls that matter to you." :
      "Select Edit layout to add your own telemetry tiles.";
    $("empty-create").hidden = !!current;
    $("empty-edit").hidden = !current || !!draft;
    cards = new Map();
    groups = new Map();
    layoutLists = [];
    if (selection && !(page() && model.locate(page(), selection))) selection = null;
    if (!draft) selection = null;
    $("custom-cards").replaceChildren();
    for (const tile of page()?.tiles ?? []) $("custom-cards").append(renderCard(tile));
    if (draft) {
      dnd.bindLayout($("custom-cards"), layoutLists);
      dnd.bindPages($("page-navigation"));
      if (panels) renderPanels();
      else library.renderTarget();
    } else dnd?.unbind();
    controls();
    repaint?.();
  }
  function renderPanels() {
    if (!draft) return;
    inspector.render();
    const lists = library.render();
    if (libraryOpen) dnd.bindLibrary(lists);
  }

  const flightToggles = {
    v_ifcs_vector_decoupling_toggle: "ifcs_coupled",
    v_ifcs_toggle_esp: "ifcs_esp",
    v_ifcs_gravity_compensation_toggle: "ifcs_gravity_compensation",
    v_ifcs_toggle_gforce_safety: "ifcs_g_safe",
    v_ifcs_throttle_swap_mode: "ifcs_cruise_mode",
    v_ifcs_speed_limiter_toggle: "ifcs_speed_limiter",
    v_ifcs_proximity_assist_toggle: "ifcs_proximity_assist",
    v_ifcs_stability_toggle: "ifcs_stability",
    v_ifcs_core_toggle: "ifcs_core",
    v_ifcs_wind_compensation_toggle: "ifcs_wind_compensation",
    v_ifcs_command_toggle: "ifcs_command_behaviour"
  };
  const toggleBindings = {
    v_lights: { field: "vehicle.state.lights_enabled" },
    v_power_toggle_weapons: { field: "vehicle.state.power.weapons" },
    v_power_toggle_shields: { field: "vehicle.state.power.shield_generators" },
    v_power_toggle_thrusters: { field: "vehicle.state.power.engines" },
    v_toggle_landing_system: { field: "vehicle.state.flight.state.gear", kind: "deployment" },
    v_vtol_toggle: { field: "vehicle.state.flight.state.vtol", kind: "deployment" },
    v_toggle_all_doors: { field: "vehicle.state.doors.open_state", kind: "doors" },
    v_toggle_all_doorlocks: { field: "vehicle.state.doors.lock_state", kind: "locks" },
    v_weapon_gimbals_state_toggle: { field: "weapons.settings.gimbals_locked", invert: true, switchLabel: "Gimbals free" },
    v_weapon_staggered_fire_toggle: { field: "weapons.settings.staggered_fire" },
    v_weapon_pip_prec_line_toggle: { field: "weapons.settings.precision_lines" },
    v_weapon_pip_combination_type_toggle: { field: "weapons.settings.use_single_pips" },
    v_weapon_pip_toggle_lead_lag: { field: "weapons.settings.use_lag_pips" },
    v_weapon_pip_fade_toggle: { field: "weapons.settings.use_fading_pips" },
    v_weapon_ui_scale_toggle: { field: "weapons.settings.magnified_ui" }
  };
  const cockpitLight = "vehicle.state.flight.settings.flight_light_amplification";
  const turretLight = "turret.light_amplification";
  const allPowerFields = ["powerplants", "engines", "weapons", "coolers", "life_support", "gravity_generators",
    "sensors", "shield_generators", "shield_emitters"].map(name => "vehicle.state.power." + name);
  for (const [action, setting] of Object.entries(flightToggles)) {
    const path = "vehicle.state.flight.settings." + setting;
    toggleBindings[action] = { field: path + ".active", availability: path + ".enabled",
      ...(setting === "ifcs_coupled" ? { invert: true, switchLabel: "Decoupling" } : {}) };
  }

  function toggleBinding(parent, action) {
    if (!parent || !action || action.widget !== "action") return null;
    if (groupKind(parent) !== "power" && parent.components.filter(item => item.widget === "action").length !== 1)
      return null;
    const binding = action.action === "v_power_toggle"
      ? { field: allPowerFields[0], kind: "allPower" } : action.action === "v_light_amplification_toggle"
      ? { field: parent.components.some(item => item.field === cockpitLight) ? cockpitLight : turretLight, kind: "light" }
      : toggleBindings[action.action];
    if (binding?.kind === "allPower" &&
        !allPowerFields.every(field => parent.components.filter(item => item.widget === "value" && item.field === field).length === 1))
      return null;
    return binding && parent.components.filter(item => item.widget === "value" && item.field === binding.field).length === 1
      ? binding : null;
  }

  function toggleState(binding, snapshot, selected, online, elapsed) {
    const fresh = path => {
      const field = snapshot?.fields?.[path];
      return online && selected.has(path) && field && !field.last_known &&
        Number.isFinite(field.age_ms) && field.age_ms + elapsed < 2000 ? field.value : null;
    };
    if (binding.availability) {
      const enabled = fresh(binding.availability);
      if (enabled === false) return { observed: "unknown", reason: "Not available on this vehicle" };
      if (enabled !== true) return { observed: "unknown", reason: "Waiting for current availability" };
    }
    if (binding.kind === "allPower") {
      const values = allPowerFields.map(fresh);
      if (!values.every(value => typeof value === "boolean"))
        return { observed: "unknown", reason: "Waiting for all current power states" };
      return { observed: values.every(Boolean) ? "on" : "mixed" };
    }
    if (binding.kind === "light") {
      const frameAge = snapshot?.last_frame_age_ms;
      const context = snapshot?.light_amplification_context;
      const path = context === "turret" ? turretLight : context === "cockpit" ? cockpitLight : null;
      const value = path && selected.has(cockpitLight) && selected.has(turretLight) &&
        Number.isFinite(frameAge) && frameAge + elapsed < 2000 ? fresh(path) : null;
      return typeof value === "boolean"
        ? { observed: value ? "on" : "off", value, context }
        : { observed: "unknown", reason: "Waiting for current seat light amplification" };
    }
    const value = fresh(binding.field);
    if (binding.kind) {
      const states = {
        deployment: {
          VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED: "off", VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED: "on",
          VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING: "transition", VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING: "transition"
        },
        doors: { DOOR_OPEN_STATE_CLOSED: "off", DOOR_OPEN_STATE_OPENED: "on" },
        locks: { DOOR_LOCK_STATE_UNLOCKED: "off", DOOR_LOCK_STATE_LOCKED: "on" }
      }[binding.kind];
      const observed = states[value] ?? "unknown";
      return { observed, reason: observed === "transition" ? "Deployment in transition" :
        observed === "unknown" ? "Waiting for current control state" : "" };
    }
    const observed = typeof value === "boolean" ? (binding.invert ? !value : value) ? "on" : "off" : "unknown";
    return { observed, reason: binding.availability && observed === "unknown" ? "Waiting for current control state" : "" };
  }

  function renderCard(tile, parent = null) {
      const card = node(parent ? "div" : "article", parent ? "combined-component" : "instrument size-" + tile.size);
      card.dataset.tileId = tile.id;
      card.dataset.widget = tile.widget;
      if (tile.widget === "combined") {
        card.classList.add("combined-card");
        card.append(node("span", "instrument-label", tile.label));
        const components = node("div", "combined-components");
        if (tile.layout) components.classList.add("layout-" + tile.layout);
        const kind = groupKind(tile);
        const paired = !draft && tile.components.map(item => toggleBinding(tile, item)).find(Boolean);
        let aggregate = null;
        if (paired && kind !== "power")
          components.classList.add("state-control");
        if (paired?.kind === "allPower") {
          aggregate = node("div", "combined-component state-primary");
          const value = node("strong", "instrument-value", "Unknown");
          value.id = "aggregate-value-" + tile.id;
          aggregate.append(node("span", "instrument-label", "All power systems"), value);
          components.append(aggregate);
        }
        if (kind === "power" && !draft) {
          components.classList.add("power-components");
          for (const [title, fields, action] of [
            ["Weapons", [powerFields[0][0]], "v_power_toggle_weapons"],
            ["Shields", [powerFields[1][0], powerFields[2][0]], "v_power_toggle_shields"],
            ["Engines", [powerFields[3][0]], "v_power_toggle_thrusters"]
          ]) {
            const row = node("section", "power-row state-control");
            row.append(node("span", "instrument-label", title));
            const values = node("div", "power-values");
            for (const field of fields) {
              const child = tile.components.find(item => item.field === field);
              const valueCard = renderCard(child, tile);
              if (fields.length === 1 && child.label.trim().toLowerCase() === title.toLowerCase())
                valueCard.classList.add("power-single-value");
              values.append(valueCard);
            }
            row.append(values, renderCard(tile.components.find(child => child.action === action), tile));
            components.append(row);
          }
        } else {
          for (const child of tile.components) {
            const childCard = renderCard(child, tile);
            if (paired && child.widget !== "action")
              childCard.classList.add(paired.kind !== "allPower" && child.field === paired.field ? "state-primary" : "state-detail");
            components.append(childCard);
          }
        }
        card.append(components);
        const summary = node("span", "combined-summary");
        summary.id = "combined-summary-" + tile.id;
        summary.setAttribute("role", "status");
        card.append(summary);
        groups.set(tile.id, { tile, summary, kind, card, aggregate });
        if (draft) {
          components.dataset.parentId = tile.id;
          layoutLists.push(components);
          decorate(card, tile, null);
        }
        return card;
      }
      const compactAction = !!parent && tile.widget === "action";
      const value = compactAction ? null : node(tile.widget === "list" ? "div" : "strong", "instrument-value", "Unknown");
      if (value) value.id = "instrument-value-" + tile.id;
      const meta = node("span", "instrument-meta", "Waiting for telemetry");
      if (!compactAction) {
        if (!parent || draft || tile.label.trim().toLowerCase() !== parent.label.trim().toLowerCase())
          card.append(node("span", "instrument-label", tile.label));
        card.append(value, meta);
      }
      let actionButton = null;
      let feedback = null;
      if (tile.widget === "action" && tile.action && (!draft || compactAction)) {
        const preset = parent && presets.find(item => item.label === parent.label &&
          item.field && parent.components.some(child => child.field === item.field) &&
          (item.actions.includes(tile.action) || item.legacyActions?.includes(tile.action)));
        const buttonLabel = preset && tile.label === actionLabel(tile.action)
          ? presetActionLabels[tile.action] : tile.label;
        actionButton = node("button", "game-action", compactAction
          ? buttonLabel + (tile.hold_ms != null ? " / HOLD " + tile.hold_ms + " MS" : "")
          : "TRIGGER / " + actionLabel(tile.action));
        actionButton.type = "button";
        actionButton.disabled = true;
        if (compactAction) {
          meta.id = "combined-reason-" + tile.id;
          actionButton.setAttribute("aria-label", (buttonLabel === tile.label ? tile.label : buttonLabel + " / " + tile.label) +
            (tile.hold_ms != null ? ", hold " + tile.hold_ms + " milliseconds" : ""));
          actionButton.setAttribute("aria-describedby", meta.id + " combined-summary-" + parent.id);
          const binding = !draft && toggleBinding(parent, tile);
          if (binding) {
            actionButton.classList.add("state-toggle");
            actionButton.dataset.observed = "unknown";
            if (binding.switchLabel) actionButton.setAttribute("aria-label", binding.switchLabel + " / Toggle");
            const observed = parent.components.find(item => item.field === binding.field);
            actionButton.setAttribute("aria-describedby", (binding.kind === "allPower" ? "aggregate-value-" + parent.id :
              "instrument-value-" + observed.id) + " " + meta.id + " combined-summary-" + parent.id);
          }
        }
        feedback = node("span", "game-action-result");
        feedback.setAttribute("role", "status");
        actionButton.addEventListener("click", async () => {
          if (busy || draft || actionButton.disabled || actionPending.has(tile.id)) return;
          if (["v_self_destruct", "v_eject", "v_emergency_exit"].includes(tile.action) &&
              !window.confirm("Trigger " + actionLabel(tile.action) + " in the game?")) return;
          actionPending.add(tile.id);
          const requestEpoch = epoch;
          actionButton.disabled = true;
          repaint?.();
          try {
            const body = { action_name: tile.action };
            if (tile.hold_ms != null) body.hold_ms = tile.hold_ms;
            const result = (await api("actions/trigger", { method: "POST", body: JSON.stringify(body) })).data;
            if (requestEpoch === epoch)
              actionFeedback.set(tile.id, result.status === "Ok" ? "ACCEPTED / CHECK GAME STATE" :
                "GAME: " + result.status + (result.message ? " / " + result.message : ""));
          } catch (error) {
            if (requestEpoch === epoch)
              actionFeedback.set(tile.id, error.message + " / The action may have executed; check the game before retrying.");
          } finally {
            if (requestEpoch === epoch) {
              actionPending.delete(tile.id);
              repaint?.();
            }
          }
        });
        if (compactAction) card.append(actionButton, meta, feedback);
        else {
          card.append(actionButton, node("span", "game-action-result"), feedback);
        }
      }
      if (draft) decorate(card, tile, parent);
      cards.set(tile.id, { tile, card, value, meta, actionButton, feedback, parent });
      return card;
  }

  function renderTriggers() {
    const configured = page()?.trigger_events ?? [];
    const selected = catalog.some(field => field.path === "events.events.type");
    const anyTriggers = profile()?.pages.some(item => item.trigger_events?.length);
    $("page-trigger-summary").textContent = !page() ? "" : configured.length
      ? "AUTO-SWITCH TO THIS PAGE / " + configured.map(readable).join(" / ")
      : "THIS PAGE / Manual selection";
    if (anyTriggers && !selected)
      $("page-trigger-summary").textContent += " / Enable events.events.type in PC settings to activate triggers.";
    $("trigger-note").textContent = !selected
      ? "Enable events.events.type in PC settings and restart collection to activate triggers. You can configure them now."
      : "Choose one or more events. Each event belongs to one page per profile. Automatic switching pauses while editing.";
    $("trigger-options").replaceChildren();
    if (!draft) return;
    if (!triggerEvents.length) {
      $("trigger-options").append(node("p", "library-note", eventCatalogError
        ? "Event catalog unavailable: " + eventCatalogError
        : "Event catalogue unavailable. Reconnect before configuring triggers."));
      return;
    }
    if (eventCatalogError)
      $("trigger-options").append(node("p", "library-note", "Event catalog refresh failed: " + eventCatalogError));
    for (const type of triggerEvents) {
      const owner = draft.pages.find(item => item.trigger_events?.includes(type));
      const option = node("label", "trigger-option");
      const checkbox = node("input");
      checkbox.type = "checkbox";
      checkbox.dataset.event = type;
      checkbox.checked = configured.includes(type);
      checkbox.disabled = busy;
      checkbox.setAttribute("aria-label", readable(type));
      const description = node("span", "trigger-description");
      description.append(node("strong", "", readable(type)), node("span", "",
        owner ? owner.id === pageId ? "Assigned to this page" : "Assigned to " + owner.name + " / move with confirmation" : "Not assigned"));
      checkbox.addEventListener("change", () => {
        if (busy || !draft) return;
        let accepted = true;
        edit(() => {
          if (checkbox.checked)
            accepted = MfdPageTriggers.assign(draft.pages, pageId, type, (oldPage, newPage) =>
              window.confirm('Move "' + readable(type) + '" from "' + oldPage.name + '" to "' + newPage.name +
                '"? The old page will lose this trigger. Save display to publish the change.'));
          else page().trigger_events = (page().trigger_events ?? []).filter(event => event !== type);
        });
        $("trigger-options").querySelector('[data-event="' + CSS.escape(type) + '"]')?.focus();
        notice(accepted ? "Page triggers updated in the draft. Save display to activate them." : "Trigger unchanged.");
      });
      option.append(checkbox, description);
      $("trigger-options").append(option);
    }
  }

  function receive(snapshot) {
    const match = eventCursor.target(snapshot, saved?.pages ?? [],
      !!saved && !draft && !busy && snapshot.connection_status === "connected");
    if (!match || match.page.id === pageId) return;
    viewVersion++;
    pageId = match.page.id;
    render();
    remember();
    notice('Switched to "' + match.page.name + '" after ' + readable(match.event.type) + ".");
  }

  function resetEvents() { eventCursor.reset(); }

  function paint(snapshot, online, elapsed, ageText) {
    const selected = new Set(snapshot?.selected_fields ?? catalog.map(item => item.path));
    for (const { tile, card, value, meta, actionButton, feedback, parent } of cards.values()) {
      if (actionButton) {
        const action = actions.find(item => item.action_name === tile.action);
        const binding = !draft && toggleBinding(parent, tile);
        const state = binding && toggleState(binding, snapshot, selected, online, elapsed);
        const gear = tile.action === "v_toggle_landing_system" &&
          parent?.components.some(item => item.field === "vehicle.state.flight.state.gear")
          ? snapshot?.fields?.["vehicle.state.flight.state.gear"]?.value : null;
        const gearTransition = gear === "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING" ||
          gear === "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING";
        const reason = draft ? "Controls cannot be triggered while editing" : !online ? "Game disconnected" : !action ? actionError || "Action unavailable" :
          !action.enabled ? "Enable the matching field on the PC" :
          tile.hold_ms != null && !action.holdable ? "This action no longer supports holding" :
          state?.reason ? state.reason :
          gearTransition ? "Landing gear is in transition" :
          busy || actionPending.has(tile.id) ? "Control busy" : "";
        actionButton.disabled = !!reason;
        actionButton.title = reason || (actionButton.classList.contains("state-toggle") ? actionButton.getAttribute("aria-label") : "");
        const message = actionPending.has(tile.id) ? "SENDING" : actionFeedback.get(tile.id) ?? "";
        if (feedback.textContent !== message) feedback.textContent = message;
        feedback.dataset.detail = message === "SENDING" || message === "ACCEPTED / CHECK GAME STATE" ? "routine" : "warning";
      }
      if (tile.widget === "action") {
        const available = actionButton && !actionButton.disabled;
        if (value) value.textContent = draft ? "CONTROL" : available ? "READY" : "UNAVAILABLE";
        meta.textContent = parent ? (!draft && online && !available ? actionButton?.title || "Action unavailable" : "") :
          draft ? "Configure before saving" : available ? "GAME ACTION" : actionButton?.title || "Action unavailable";
        meta.dataset.detail = available || actionButton?.title === "Control busy" ? "routine" : "warning";
        card.dataset.state = draft || available ? "live" : "unavailable";
        continue;
      }
      const field = snapshot?.fields?.[tile.field];
      const definition = catalog.find(item => item.path === tile.field);
      const mode = !tile.format || tile.format === "auto" ? definition?.display_format ?? "number" : tile.format;
      const maximum = selected.has(definition?.maximum_field) ? snapshot?.fields?.[definition.maximum_field] : null;
      const maximumValue = MfdPresentation.maximumValue(field, maximum);
      const needsMaximum = mode === "percent_max" && field?.value != null && !MfdPresentation.validMaximum(maximumValue);
      const invalidTimestamp = mode === "timestamp_utc" && field?.value != null && MfdPresentation.timestamp(field.value) === null;
      const history = tile.field === "events.events.type";
      card.dataset.color = "neutral";
      if (!selected.has(tile.field) || !field) {
        delete value.dataset.signature;
        value.textContent = !selected.has(tile.field) ? "Not selected" : "Unknown";
        meta.textContent = !selected.has(tile.field) ? "Enable this field in PC settings" : online ? "No value received" : "Waiting / offline";
        meta.dataset.detail = "warning";
        card.dataset.state = "unavailable";
        continue;
      }
      const age = Number.isFinite(field.age_ms) ? field.age_ms + elapsed : NaN;
      const contractCurrent = tile.field.startsWith("actor.state.tracked_contract.details.") &&
        Number.isFinite(age) && Number.isFinite(snapshot.last_frame_age_ms) &&
        snapshot.last_frame_age_ms + elapsed < 2000;
      const fresh = contractCurrent || Number.isFinite(age) && age < 2000;
      const state = !online ? "OFFLINE / LAST KNOWN" : field.last_known ? "LAST KNOWN" : field.value === null ? "UNKNOWN" :
        history ? "HISTORY" : contractCurrent ? "CURRENT" : !Number.isFinite(age) ? "AGE UNKNOWN" : !fresh ? "STALE" : "LIVE";
      const rule = tile.widget === "status" && field.value !== null
        ? tile.rules.find(item => item.value === String(field.value)) : null;
      if (tile.widget === "list" && Array.isArray(field.value)) {
        const signature = JSON.stringify([field.value, mode, tile.decimals, definition?.type]);
        if (value.dataset.signature !== signature) {
          value.replaceChildren();
          const faces = tile.field === "vehicle.state.shields.faces"
            ? { 1: ["Bubble"], 2: ["Front", "Back"], 4: ["Front", "Back", "Left", "Right"] }[field.value.length] : null;
          for (const [index, item] of field.value.entries()) {
            const formatted = MfdPresentation.format(item, tile.decimals, mode, null, definition?.type);
            value.append(node("div", "list-value", faces ? faces[index] + " / " + formatted : formatted));
          }
          if (!field.value.length) value.textContent = "None";
          value.dataset.signature = signature;
        }
      } else {
        const preset = parent && presets.find(item => item.label === parent.label &&
          (item.field === tile.field || item.kind === "hud" && tile.field === hudNav ||
           item.kind === "power" && powerFields.some(([field]) => field === tile.field)));
        const booleanLabels = preset && presetBooleanLabels[preset.label];
        value.textContent = rule?.label ?? (tile.widget === "value" && (!tile.format || tile.format === "auto") &&
          booleanLabels && typeof field.value === "boolean"
          ? booleanLabels[field.value ? 0 : 1]
          : MfdPresentation.format(field.value, tile.decimals, mode, maximumValue, definition?.type));
        delete value.dataset.signature;
      }
      if (rule && online && !field.last_known && fresh) card.dataset.color = rule.color;
      meta.textContent = state + " / " + (contractCurrent ? "RECEIVED " : "") + ageText(age);
      if (history && snapshot.events_dropped > 0) {
        meta.textContent += " / " + snapshot.events_dropped + " EARLIER EVENTS DROPPED";
        card.dataset.color = "amber";
      }
      if (needsMaximum && !rule)
        meta.textContent = "PERCENTAGE UNAVAILABLE / " + meta.textContent +
          " / Enable and receive matching " + (definition?.maximum_field ?? "maximum field");
      if (invalidTimestamp && !rule) meta.textContent = "INVALID UTC TIMESTAMP / " + meta.textContent;
      card.dataset.state = !online ? "offline" : field.last_known ? "last-known" :
        field.value === null || (needsMaximum || invalidTimestamp) && !rule ? "unavailable" : !history && !fresh ? "stale" : "live";
      meta.dataset.detail = card.dataset.state === "live" && !(history && snapshot.events_dropped > 0) ? "routine" : "warning";
    }
    for (const { tile, summary, aggregate } of groups.values()) {
      if (!draft) {
        for (const action of tile.components.filter(item => item.widget === "action")) {
          const binding = toggleBinding(tile, action);
          if (!binding) continue;
          const state = toggleState(binding, snapshot, selected, online, elapsed);
          const entry = cards.get(tile.components.find(item => item.field === binding.field).id);
          cards.get(action.id).actionButton.dataset.observed = state.observed;
          if (binding.kind === "allPower") {
            aggregate.children[1].textContent = state.observed === "on" ? "All on" :
              state.observed === "mixed" ? "Not all on" : "Unknown";
            aggregate.dataset.state = state.observed === "unknown" ? "unavailable" : "live";
          } else if (binding.kind === "light") {
            const source = state.context === "turret" ? turretLight : cockpitLight;
            const definition = catalog.find(item => item.path === source);
            const mode = !entry.tile.format || entry.tile.format === "auto"
              ? definition?.display_format ?? "number" : entry.tile.format;
            const formatted = tile.label === "Flight light amplification" && (!entry.tile.format || entry.tile.format === "auto")
              ? state.value ? "On" : "Off"
              : MfdPresentation.format(state.value, entry.tile.decimals, mode, null, definition?.type);
            entry.value.textContent = state.context
              ? (state.context === "turret" ? "Turret / " : "Cockpit / ") + formatted
              : "Unknown";
            entry.card.dataset.state = state.context ? "live" : "unavailable";
            entry.meta.textContent = state.context ? "LIVE / " + ageText(snapshot.fields[source].age_ms + elapsed) :
              !selected.has(cockpitLight) || !selected.has(turretLight) ? "Enable cockpit and turret light amplification fields on the PC" :
                state.reason;
            entry.meta.dataset.detail = state.context ? "routine" : "warning";
          } else if ((binding.availability && state.reason) || (binding.kind && state.observed === "unknown")) {
            entry.value.textContent = state.reason === "Not available on this vehicle" ? "Unavailable" : "Unknown";
            entry.card.dataset.state = "unavailable";
            entry.meta.textContent = state.reason;
            entry.meta.dataset.detail = "warning";
          } else if (binding.invert && state.observed !== "unknown") {
            entry.value.textContent += " / " + binding.switchLabel + " " + state.observed;
          }
        }
      }
      const controls = tile.components.filter(component => component.widget === "action");
      const warnings = [];
      const entries = controls.map(component => cards.get(component.id)).filter(Boolean);
      const reason = entries[0]?.actionButton?.disabled ? entries[0].actionButton.title : "";
      if (!draft && reason && entries.every(entry => entry.actionButton?.disabled && entry.actionButton.title === reason)) {
        warnings.push("CONTROLS / " + reason.toUpperCase());
        for (const entry of entries) entry.meta.textContent = "";
      }
      const message = warnings.join(" / ");
      if (summary.textContent !== message) summary.textContent = message;
      summary.dataset.detail = reason === "Control busy" ? "routine" : "warning";
    }
  }

  async function refresh(force = false) {
    const version = viewVersion;
    const result = await api("profiles", { headers: !force && etag ? { "If-None-Match": etag } : {} });
    if (version !== viewVersion) return;
    if (!result.unchanged) {
      summaries = result.data;
      etag = result.etag;
      renderProfiles();
    }
    if (saved) {
      const latest = summaries.find(item => item.id === saved.id);
      if (!latest || latest.revision !== saved.revision) {
        if (draft) {
          notice("This profile changed or was deleted on another display. Your draft has not been overwritten.", true);
          $("conflict-actions").hidden = false;
        } else if (!latest) {
          saved = null;
          pageId = null;
          render();
          notice("The active profile was deleted on another display. Choose a profile.", true);
        } else {
          const latestProfile = (await api("profiles/" + saved.id)).data;
          if (version !== viewVersion) return;
          saved = latestProfile;
          render();
          notice("Profile updated from the PC.");
        }
      }
    }
    if (!saved && !draft) {
      const preferred = summaries.find(item => item.id === preference?.profile);
      const onlyProfile = summaries.length === 1 ? summaries[0] : null;
      const next = preferred ?? onlyProfile;
      if (next) await selectProfile(next.id, version);
    }
    controls();
  }
  function reportCatalogErrors() {
    const errors = [
      fieldCatalogError && "Field catalog unavailable: " + fieldCatalogError,
      eventCatalogError && "Event catalog unavailable: " + eventCatalogError
    ].filter(Boolean);
    if (errors.length) notice(errors.join(" / "), true);
    else if (/^(Field|Event) catalog unavailable:/.test($("workspace-message").textContent)) notice("");
  }
  async function refreshCatalogs() {
    const requestEpoch = epoch;
    const previousFieldError = fieldCatalogError;
    const previousEventError = eventCatalogError;
    let changed = false;
    const [fields, events] = await Promise.allSettled([api("fields"), api("events")]);
    if (requestEpoch !== epoch) return null;
    const errorMessage = reason => reason instanceof Error ? reason.message : String(reason);
    if (fields.status === "fulfilled" && Array.isArray(fields.value.data)) {
      const next = fields.value.data;
      if (JSON.stringify(next) !== JSON.stringify(catalog)) {
        catalog = next;
        changed = true;
      }
      fieldCatalogError = "";
    } else {
      fieldCatalogError = fields.status === "rejected"
        ? errorMessage(fields.reason)
        : "Invalid field catalog.";
    }
    if (events.status === "fulfilled" && Array.isArray(events.value.data)) {
      const next = events.value.data;
      if (JSON.stringify(next) !== JSON.stringify(triggerEvents)) {
        triggerEvents = next;
        changed = true;
      }
      eventCatalogError = "";
    } else {
      eventCatalogError = events.status === "rejected"
        ? errorMessage(events.reason)
        : "Invalid event catalog.";
    }
    const errorsChanged = fieldCatalogError !== previousFieldError || eventCatalogError !== previousEventError;
    if (changed || errorsChanged) {
      refreshCatalogView();
      renderTriggers();
    }
    if (changed) {
      renderStarter();
      repaint?.();
    }
    reportCatalogErrors();
    return { fieldError: fieldCatalogError, eventError: eventCatalogError };
  }
  async function selectProfile(id, version = viewVersion) {
    const next = id ? (await api("profiles/" + id)).data : null;
    if (version !== viewVersion) return;
    saved = next;
    draft = null;
    pageId = preference?.profile === id ? preference.page : next?.pages[0].id;
    $("conflict-actions").hidden = true;
    render();
    remember();
    notice(next ? "Profile loaded from PC." : "Create a profile or choose an existing display.");
  }
  async function start() {
    await run(async () => {
      if (!await refreshCatalogs()) return;
      await refreshActions();
      await refresh(true);
      renderLibrary();
      render();
      reportCatalogErrors();
    });
  }
  async function reconnected() {
    if (!getToken() || busy || polling) return;
    polling = true;
    try { await refreshCatalogs(); }
    catch (error) { notice(error.message, true); }
    finally { polling = false; }
  }
  function reset() {
    epoch++;
    viewVersion++;
    saved = draft = null;
    pageId = null;
    selection = null;
    libraryOpen = inspectorOpen = false;
    deferredCatalogRender = deferredFullRender = false;
    editHistory.clear();
    hideToast();
    summaries = catalog = actions = actionLibrary = [];
    actionError = libraryError = "";
    fieldCatalogError = eventCatalogError = "";
    actionFeedback.clear();
    actionPending.clear();
    triggerEvents = [];
    resetEvents();
    etag = null;
    $("conflict-actions").hidden = true;
    render();
  }

  async function refreshActions() {
    const previous = JSON.stringify([actions, actionLibrary, actionError, libraryError]);
    let error = "", warning = "";
    try {
      const result = await api("actions");
      const next = result.data;
      if (!Array.isArray(next)) throw new Error("Invalid game action catalog.");
      actions = next;
      if (result.libraryWarning) warning = "Live controls could not be saved to the action library.";
    } catch (failure) {
      actions = [];
      error = failure.message;
    }
    try {
      const next = (await api("action-library")).data;
      if (!Array.isArray(next)) throw new Error("Invalid saved action library.");
      actionLibrary = next;
      libraryError = warning;
    } catch (failure) {
      actionLibrary = actions;
      libraryError = failure.message;
    }
    actionError = error;
    if (previous !== JSON.stringify([actions, actionLibrary, actionError, libraryError])) refreshCatalogView(true);
  }

  // Editor functions are kept separate from the telemetry paint path.
  const narrow = () => !!window.matchMedia?.("(max-width: 1100px)").matches;
  function renderLibrary() {
    if (!draft) return;
    renderPanels();
  }
  function refreshCatalogView(full = false) {
    if (dnd?.active()) {
      deferredCatalogRender = true;
      deferredFullRender ||= full;
    } else if (full) render();
    else renderLibrary();
  }
  function flushCatalogView() {
    if (!deferredCatalogRender) return;
    const full = deferredFullRender;
    deferredCatalogRender = deferredFullRender = false;
    refreshCatalogView(full);
  }
  // Applies one undoable change to the draft. Keyed edits (typing) share a single undo step per field.
  function edit(mutate, { key = null, message = "", toast = false, panels = true } = {}) {
    if (busy || !draft) return undefined;
    const before = JSON.stringify(draft);
    const snapshot = { draft: JSON.parse(before), pageId, selection };
    let result;
    try { result = mutate(page(), draft); }
    catch (error) {
      draft = snapshot.draft;
      pageId = snapshot.pageId;
      selection = snapshot.selection;
      render();
      notice(error.message, true);
      return undefined;
    }
    if (JSON.stringify(draft) !== before) {
      if (!key || key !== coalesce) editHistory.record(snapshot);
      coalesce = key;
    }
    render({ panels });
    if (message) toast ? showToast(message) : notice(message);
    return result;
  }
  function restore(state) {
    draft = state.draft;
    pageId = draft.pages.some(item => item.id === state.pageId) ? state.pageId : draft.pages[0].id;
    selection = state.selection;
    coalesce = null;
    render();
  }
  function undo() {
    if (busy || !draft || !editHistory.canUndo) return;
    restore(editHistory.undo({ draft, pageId, selection }));
    hideToast();
    notice("Change undone.");
  }
  function redo() {
    if (busy || !draft || !editHistory.canRedo) return;
    restore(editHistory.redo({ draft, pageId, selection }));
    notice("Change redone.");
  }
  function showToast(message) {
    $("toast-message").textContent = message;
    $("editor-toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 6000);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    $("editor-toast").hidden = true;
  }
  function beginEditing() {
    selection = null;
    coalesce = null;
    editHistory.clear();
    libraryOpen = !narrow();
    inspectorOpen = false;
    hideToast();
  }
  function select(id, open = true) {
    if (!draft || busy) return;
    selection = id;
    coalesce = null;
    inspectorOpen = !!id && open;
    if (inspectorOpen && narrow()) libraryOpen = false;
    render();
  }
  function removeTile(id) {
    const found = page() && model.locate(page(), id);
    if (!found) return;
    edit(current => {
      model.remove(current, id);
      if (selection === id || found.tile.components?.some(item => item.id === selection)) selection = null;
    }, { message: 'Removed "' + found.tile.label + '".', toast: true });
  }
  function fromLibrary(key) {
    const [kind, ...rest] = key.split(":");
    const value = rest.join(":");
    const base = { id: uuid(), decimals: 2, format: "auto", rules: [], size: "normal" };
    if (kind === "preset") return presetTile(presets[Number(value)]);
    if (kind === "field") {
      const field = catalog.find(item => item.path === value);
      return { ...base, field: value, label: label(value), widget: field?.repeated ? "list" : "value" };
    }
    if (kind === "action") return { ...base, field: "", label: actionLabel(value).slice(0, 80), widget: "action", action: value };
    throw new Error("Unknown library item.");
  }
  // The group that "+" adds into: the selected combined card, or the card that holds the selected item.
  function targetGroup() {
    const found = selection && page() && model.locate(page(), selection);
    return found ? found.parent ?? (found.tile.widget === "combined" ? found.tile : null) : null;
  }
  function addFromLibrary(key, parentId, index) {
    const tile = fromLibrary(key);
    edit(current => {
      let target = parentId ?? null, at = index ?? Infinity;
      if (parentId === undefined) {
        const found = selection && model.locate(current, selection);
        const group = targetGroup();
        if (group && tile.widget !== "combined") target = group.id;
        else if (found) at = current.tiles.indexOf(found.parent ?? found.tile) + 1;
      }
      model.insert(current, tile, target, at);
      selection = tile.id;
    }, { message: 'Added "' + tile.label + '". Save to keep it.' });
    closeLibraryDrawer();
  }
  // On narrow screens the drawer covers the layout, so it closes once something was added.
  function closeLibraryDrawer() {
    if (!libraryOpen || !narrow()) return;
    libraryOpen = false;
    controls();
  }
  function addOnto(key, targetId) {
    const tile = fromLibrary(key);
    edit(current => {
      const targetIndex = current.tiles.findIndex(item => item.id === targetId);
      current.tiles.push(tile);
      const group = model.combine(current, tile.id, targetId, uuid);
      if (group === tile && targetIndex >= 0) {
        current.tiles.splice(current.tiles.indexOf(tile), 1);
        current.tiles.splice(targetIndex, 0, tile);
      }
      selection = group?.id ?? tile.id;
    }, { message: 'Added "' + tile.label + '" to a combined card.' });
    closeLibraryDrawer();
  }
  function combineTiles(sourceId, targetId) {
    edit(current => {
      const group = model.combine(current, sourceId, targetId, uuid);
      if (group) selection = group.id;
    }, { message: "Cards combined. Undo to separate them again." });
  }
  function decorate(card, tile, parent) {
    const selected = selection === tile.id;
    card.tabIndex = 0;
    card.classList.toggle("selected", selected);
    card.setAttribute("aria-label", tile.label + (parent ? ", item in " + parent.label : ", " + model.sizeNames[tile.size] + " card") +
      ". Enter for settings, Alt and arrow keys to move, Delete to remove.");
    card.addEventListener("click", event => {
      event?.stopPropagation?.();
      if (event?.target?.closest?.(".card-toolbar, .game-action")) return;
      select(tile.id, selected || !narrow());
    });
    card.addEventListener("keydown", event => {
      if (event.target !== card) return;
      const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
      if (event.altKey && delta) {
        event.preventDefault();
        edit(current => model.shift(current, tile.id, delta));
        refocus(tile.id);
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        select(tile.id);
        refocus(tile.id);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        removeTile(tile.id);
      } else if (event.key === "Escape" && selection) {
        select(null);
        refocus(tile.id);
      }
    });
    if (!parent) card.append(node("span", "size-chip", model.sizeNames[tile.size].toUpperCase()));
    if (!selected) return;
    const toolbar = node("div", "card-toolbar");
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", "Card actions for " + tile.label);
    const tool = (text, title, action) => {
      const button = node("button", "", text);
      button.type = "button";
      button.title = title;
      button.setAttribute("aria-label", title);
      button.disabled = busy;
      button.addEventListener("click", event => { event?.stopPropagation?.(); action(); });
      toolbar.append(button);
      return button;
    };
    if (!parent) {
      tool("−", "Make " + tile.label + " smaller", () => edit(current => model.resize(current, tile.id, model.step(tile.size, -1))));
      toolbar.append(node("span", "size-readout", model.sizeNames[tile.size].toUpperCase()));
      tool("+", "Make " + tile.label + " larger", () => edit(current => model.resize(current, tile.id, model.step(tile.size, 1))));
    } else tool("↥", "Move " + tile.label + " out of " + parent.label,
      () => edit(current => model.move(current, tile.id, null, current.tiles.indexOf(parent) + 1)));
    tool("⚙", "Settings for " + tile.label, () => { inspectorOpen = true; if (narrow()) libraryOpen = false; controls(); });
    tool("⧉", "Duplicate " + tile.label, () => edit(current => { selection = model.duplicate(current, tile.id, uuid).id; }));
    tool("✕", "Remove " + tile.label, () => removeTile(tile.id));
    card.append(toolbar);
  }
  function refocus(id) {
    (cards.get(id)?.card ?? groups.get(id)?.card)?.focus?.();
  }
  function createEditor() {
    const context = {
      $, node, readable, label, actionLabel, colors, uuid,
      state: () => ({ busy, page: page(), selection, catalog, actionLibrary, actionError, libraryError, fieldCatalogError }),
      edit, select, remove: removeTile, add: key => addFromLibrary(key),
      setSelection: id => { selection = id; },
      target: () => targetGroup()?.label ?? null,
      close: () => { inspectorOpen = false; if (!narrow()) selection = null; render(); }
    };
    library = MfdEditorLibrary.create(context);
    inspector = MfdEditorInspector.create(context);
    dnd = MfdEditorDnd.create({
      disabled: () => busy,
      move: (id, parentId, index) => edit(current => { model.move(current, id, parentId, index); }),
      combine: combineTiles,
      add: (key, parentId, index) => addFromLibrary(key, parentId, index),
      addOnto,
      movePage: (from, to) => edit(() => { model.movePage(draft, from, to); }),
      cancel: () => render(),
      dragEnd: flushCatalogView
    });
  }

  function validate(value) {
    const text = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
    const keys = (object, allowed) => object && typeof object === "object" && !Array.isArray(object) && Object.keys(object).every(key => allowed.includes(key));
    if (!keys(value, ["schema_version", "id", "revision", "name", "pages"]) || value.schema_version !== 1 || !text(value.name, 80) ||
        !Array.isArray(value.pages) || value.pages.length < 1 || value.pages.length > limits.pages)
      throw new Error("Invalid profile schema, name or page count.");
    const ids = new Set();
    const identity = id => {
      if (typeof id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ||
          id === "00000000-0000-0000-0000-000000000000" || ids.has(id.toLowerCase())) throw new Error("Page and tile IDs must be unique UUIDs.");
      ids.add(id.toLowerCase());
    };
    function validateTile(tile, component = false) {
        if (!keys(tile, ["id", "field", "label", "widget", "size", "decimals", "format", "rules", "action", "hold_ms", "components", "layout"]) ||
            !(["action", "combined"].includes(tile.widget) ? tile.field === "" : text(tile.field, 1024)) || !text(tile.label, 80) ||
            !["value", "status", "list", "action", "combined"].includes(tile.widget) || !model.sizes.includes(tile.size) ||
            !["auto", "number", "speed_kmh", "percent_fraction", "percent", "percent_max"].includes(tile.format === undefined ? "auto" : tile.format) ||
            tile.format === "speed_kmh" && tile.field !== "vehicle.state.flight.instruments.speed" ||
            !Number.isInteger(tile.decimals) || tile.decimals < 0 || tile.decimals > 6 || !Array.isArray(tile.rules) ||
            tile.rules.length > 32 || tile.widget !== "status" && tile.rules.length ||
            tile.action !== undefined && (typeof tile.action !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tile.action)) ||
            tile.widget === "action" && !tile.action ||
            tile.widget !== "action" && tile.action !== undefined ||
            ["action", "combined"].includes(tile.widget) && tile.format !== undefined && !["auto", "number"].includes(tile.format) ||
            tile.widget === "combined" && (component || !Array.isArray(tile.components) || !tile.components.length || tile.components.length > limits.components) ||
            tile.widget !== "combined" && tile.components !== undefined ||
            tile.layout !== undefined && (tile.widget !== "combined" || !["vertical", "horizontal"].includes(tile.layout)) ||
            tile.hold_ms !== undefined && (!tile.action || !Number.isInteger(tile.hold_ms) || tile.hold_ms < 1 || tile.hold_ms > 5000))
          throw new Error("Invalid tile settings.");
        identity(tile.id);
        if (tile.widget === "combined") {
          for (const child of tile.components) validateTile(child, true);
          return;
        }
        const field = catalog.find(field => field.path === tile.field);
        if (field && field.repeated !== (tile.widget === "list")) throw new Error("Widget is incompatible with its field.");
        if (field && tile.format && !["auto", "number"].includes(tile.format) && (
          !field.numeric || tile.format === "percent_max" && !field.maximum_field
        )) throw new Error("Display format is incompatible with its field.");
        const values = new Set();
        for (const rule of tile.rules) {
          if (!keys(rule, ["value", "label", "color"]) || !text(rule.value, 128) || !text(rule.label, 80) ||
              !colors.includes(rule.color) || values.has(rule.value)) throw new Error("Invalid or duplicate status rule.");
          values.add(rule.value);
        }
    }
    for (const item of value.pages) {
      if (!keys(item, ["id", "name", "tiles", "trigger_events"]) || !text(item.name, 80) || !Array.isArray(item.tiles) || item.tiles.length > limits.tiles)
        throw new Error("Invalid page name or tile count.");
      identity(item.id);
      for (const tile of item.tiles) validateTile(tile);
    }
    MfdPageTriggers.validate(value.pages, triggerEvents);
    if (new TextEncoder().encode(JSON.stringify(value)).length > limits.bytes) throw new Error("Profiles must not exceed 512 KiB.");
  }

  async function save(asCopy = false) {
    if (eventCatalogError && draft.pages.some(item => item.trigger_events?.length))
      throw new Error("Event catalog unavailable: retry before saving page triggers.");
    validate(draft);
    const pageIndex = draft.pages.findIndex(item => item.id === pageId);
    const creating = asCopy || !saved;
    const result = await api("profiles" + (creating ? "" : "/" + saved.id), {
      method: creating ? "POST" : "PUT",
      headers: creating ? {} : { "If-Match": '"' + saved.revision + '"' },
      body: JSON.stringify(draft)
    });
    saved = result.data; draft = null; pageId = saved.pages[pageIndex].id;
    editHistory.clear();
    hideToast();
    $("conflict-actions").hidden = true;
    render(); remember();
    await refresh(true);
    notice("Profile saved on the PC.");
  }
  function exportProfile() {
    const exported = clone(profile());
    delete exported.id; delete exported.revision;
    validate(exported);
    const url = URL.createObjectURL(new Blob([JSON.stringify(exported)], { type: "application/json" }));
    const link = node("a");
    link.href = url; link.download = "mfd-profile.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notice(draft ? "Unsaved draft exported." : "Profile exported.");
  }

  function init(tokenReader, paintDisplay) {
    getToken = tokenReader; repaint = paintDisplay;
    try { preference = JSON.parse(localStorage.getItem("mfd-active-view") ?? "null"); }
    catch {
      preferenceWarning = "This browser could not read its saved view preference. PC profiles are unaffected.";
      notice("");
    }
    $("profile-select").addEventListener("change", () => {
      const id = $("profile-select").value;
      if (!canLeave()) { renderProfiles(); return; }
      run(() => selectProfile(id));
    });
    $("new-profile").addEventListener("click", () => {
      if (busy || draft || summaries.length >= limits.profiles) return;
      return run(async () => {
        const errors = await refreshCatalogs();
        if (!errors) return;
        if (errors.fieldError) throw new Error(errors.fieldError);
        selectedStarter = "flight";
        renderStarter();
        notice(errors.eventError ? "Event catalog unavailable: " + errors.eventError : "");
        $("starter-dialog").showModal();
      });
    });
    $("empty-create").addEventListener("click", () => $("new-profile").click());
    $("empty-edit").addEventListener("click", () => $("edit-profile").click());
    for (const id of Object.keys(starters))
      $("starter-" + id).addEventListener("click", () => { selectedStarter = id; renderStarter(); });
    $("cancel-starter").addEventListener("click", () => $("starter-dialog").close());
    $("starter-dialog").addEventListener("close", () => {
      if (draft) return;
      if (!$("empty-create").hidden) $("empty-create").focus();
      else $("profile-actions-menu").querySelector("summary").focus();
    });
    $("create-starter").addEventListener("click", () => run(() => {
      const starter = starters[selectedStarter];
      draft = { schema_version: 1, name: starter.name, pages: [{
        id: uuid(), name: starter.name, tiles: starter.presets.map(name => presetTile(presets.find(item => item.label === name)))
      }] };
      saved = null; pageId = draft.pages[0].id;
      beginEditing();
      $("starter-dialog").close();
      render(); notice("Your layout is a draft. Save it to share it with your displays.");
    }).then(() => { if (draft) $("profile-name").focus(); }));
    $("edit-profile").addEventListener("click", () => run(async () => {
      const errors = await refreshCatalogs();
      if (!errors) return;
      if (errors.fieldError) throw new Error(errors.fieldError);
      saved = (await api("profiles/" + saved.id)).data;
      draft = clone(saved);
      beginEditing();
      render();
      notice(errors.eventError ? "Editing a local draft. Event catalog unavailable: " + errors.eventError :
        "Editing a local draft. Other displays keep the saved layout.");
    }));
    $("save-profile").addEventListener("click", () => run(() => save()));
    $("save-copy").addEventListener("click", () => run(() => save(true)));
    $("reload-profile").addEventListener("click", () => {
      if (canLeave()) run(async () => {
        await refresh(true);
        await selectProfile(summaries.some(item => item.id === saved?.id) ? saved.id : "");
      });
    });
    $("cancel-edit").addEventListener("click", () => {
      if (!canLeave()) return;
      run(async () => {
        draft = null; $("conflict-actions").hidden = true;
        editHistory.clear();
        hideToast();
        render();
        await refresh(true); render(); notice("Draft discarded.");
      });
    });
    $("copy-profile").addEventListener("click", () => run(async () => {
      const copy = clone(saved); copy.name = (copy.name + " copy").slice(0, 80);
      saved = (await api("profiles", { method: "POST", body: JSON.stringify(copy) })).data;
      pageId = saved.pages[0].id; await refresh(true); render(); remember(); notice("Profile duplicated.");
    }));
    $("delete-profile").addEventListener("click", () => {
      if (!window.confirm("Delete this shared profile from the PC? All displays will lose access to it.")) return;
      return run(async () => {
        await api("profiles/" + saved.id, { method: "DELETE", headers: { "If-Match": '"' + saved.revision + '"' } });
        saved = null; pageId = null; await refresh(true); render(); notice("Profile deleted.");
      });
    });
    createEditor();
    $("profile-name").addEventListener("input", event => {
      edit(() => { draft.name = event.target.value; }, { key: "profile-name", panels: false });
    });
    $("page-name").addEventListener("input", event => {
      edit(current => { current.name = event.target.value; }, { key: "page-name:" + pageId, panels: false });
    });
    $("add-page").addEventListener("click", () => edit(() => {
      pageId = model.addPage(draft, uuid).id;
      selection = null;
    }, { message: "Page added." }));
    $("duplicate-page").addEventListener("click", () => edit(() => {
      pageId = model.duplicatePage(draft, pageId, uuid).id;
      selection = null;
    }, { message: "Page duplicated. Its triggers stay on the original page." }));
    for (const [id, delta] of [["move-page-left", -1], ["move-page-right", 1]])
      $(id).addEventListener("click", () => edit(() => {
        const index = draft.pages.findIndex(item => item.id === pageId);
        if (index >= 0 && index + delta >= 0 && index + delta < draft.pages.length)
          model.movePage(draft, index, index + delta);
      }, { message: "Page moved." }));
    $("delete-page").addEventListener("click", () => {
      const name = page()?.name;
      edit(() => {
        pageId = model.removePage(draft, pageId).id;
        selection = null;
      }, { message: 'Deleted page "' + name + '".', toast: true });
    });
    $("undo-edit").addEventListener("click", undo);
    $("redo-edit").addEventListener("click", redo);
    $("toast-undo").addEventListener("click", undo);
    $("library-toggle").addEventListener("click", () => {
      libraryOpen = !libraryOpen;
      if (libraryOpen && narrow()) inspectorOpen = false;
      controls();
      renderLibrary();
      if (libraryOpen) $("field-search").focus();
    });
    $("library-close").addEventListener("click", () => {
      libraryOpen = false;
      controls();
      $("library-toggle").focus();
    });
    $("page-settings-toggle").addEventListener("click", () => {
      selection = null;
      inspectorOpen = true;
      if (narrow()) libraryOpen = false;
      render();
    });
    $("inspector-close").addEventListener("click", () => {
      inspectorOpen = false;
      controls();
      $("page-settings-toggle").focus();
    });
    $("field-search").addEventListener("input", renderLibrary);
    for (const button of $("library-tabs").children)
      button.addEventListener("click", () => {
        library.select(button.dataset.tab);
        renderLibrary();
      });
    $("custom-cards").addEventListener("click", event => {
      if (draft && selection && event?.target === $("custom-cards")) select(null);
    });
    window.addEventListener("keydown", event => {
      if (!draft || busy) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName ?? "");
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && !typing && (key === "z" || key === "y")) {
        event.preventDefault();
        if (key === "y" || event.shiftKey) redo(); else undo();
      } else if (event.key === "Escape" && !typing) {
        if (libraryOpen && narrow()) { libraryOpen = false; controls(); }
        else if (selection) select(null);
      }
    });
    $("export-profile").addEventListener("click", () => run(exportProfile));
    $("export-draft").addEventListener("click", () => run(exportProfile));
    $("import-profile").addEventListener("click", () => $("import-file").click());
    $("import-file").addEventListener("change", event => {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;
      run(async () => {
        if (file.size > limits.bytes) throw new Error("Import must not exceed 512 KiB.");
        const imported = JSON.parse(await file.text());
        validate(imported);
        const missing = imported.pages.flatMap(item => item.tiles).flatMap(tile => tile.widget === "combined" ? tile.components : [tile])
          .some(tile => tile.widget !== "action" && !catalog.some(field => field.path === tile.field));
        if (missing && !window.confirm("Some imported fields are not enabled on this PC. They will be unavailable. Continue without enabling them?")) return;
        saved = (await api("profiles", { method: "POST", body: JSON.stringify(imported) })).data;
        draft = null; pageId = saved.pages[0].id;
        await refresh(true); render(); remember(); notice("Imported as a new profile.");
      });
    });
    window.addEventListener("beforeunload", event => {
      if (dirty()) { event.preventDefault(); event.returnValue = ""; }
    });
    setInterval(async () => {
      if (!getToken() || busy || polling) return;
      polling = true;
      try {
        if (!await refreshCatalogs()) return;
        await refresh(); await refreshActions();
      }
      catch (error) { notice(error.message, true); }
      finally { polling = false; }
    }, 5000);
    render();
  }
  return { init, start, reset, canLeave, paint, receive, resetEvents, reconnected };
})();
