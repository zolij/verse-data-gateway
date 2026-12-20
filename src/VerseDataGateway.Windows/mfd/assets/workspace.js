"use strict";

const MfdWorkspace = (() => {
  const $ = id => document.getElementById(id);
  const limits = { profiles: 32, pages: 16, tiles: 64, components: 16, bytes: 512 * 1024 };
  const colors = ["neutral", "green", "amber", "red", "blue"];
  const presets = [
    { label: "Vehicle lights", description: "See and toggle exterior lights.", field: "vehicle.state.lights_enabled", actions: ["v_lights"], legacyActions: ["v_lights_on", "v_lights_off"] },
    { label: "Landing gear", description: "See gear deployment and toggle it.", field: "vehicle.state.flight.state.gear", actions: ["v_toggle_landing_system"], legacyActions: ["v_deploy_landing_system", "v_retract_landing_system"] },
    { label: "G-safe", description: "See and toggle G-force protection.", field: "vehicle.state.flight.settings.ifcs_g_safe.active", actions: ["v_ifcs_toggle_gforce_safety"], legacyActions: ["v_ifcs_gsafe_on", "v_ifcs_gsafe_off"], fields: [
      ["vehicle.state.flight.settings.ifcs_g_safe.active", "G-safe"],
      ["vehicle.state.flight.settings.ifcs_g_safe.enabled", "Available"]
    ] },
    { label: "Coupled flight", description: "See and toggle coupled flight.", field: "vehicle.state.flight.settings.ifcs_coupled.active", actions: ["v_ifcs_vector_decoupling_toggle"], legacyActions: ["v_ifcs_vector_decoupling_on", "v_ifcs_vector_decoupling_off"], fields: [
      ["vehicle.state.flight.settings.ifcs_coupled.active", "Coupled flight"],
      ["vehicle.state.flight.settings.ifcs_coupled.enabled", "Available"]
    ] },
    { label: "Master mode", description: "See the current mode and spool status; cycle modes.", field: "vehicle.state.master_mode.mode", actions: ["v_master_mode_cycle"], legacyActions: ["v_master_mode_set_scm"], fields: [
      ["vehicle.state.master_mode.mode", "Master mode"],
      ["vehicle.state.master_mode.spooled", "Spooled"]
    ] },
    { label: "Advanced HUD", description: "See and toggle the HUD for the current SCM or NAV mode.", field: "vehicle.state.flight.settings.advanced_hud_enabled_scm", actions: ["v_flight_advanced_hud_toggle"], legacyActions: ["v_flight_advanced_hud_on"], kind: "hud" },
    { label: "Flight light amplification", description: "See and toggle cockpit night vision.", field: "vehicle.state.flight.settings.flight_light_amplification", actions: ["v_light_amplification_toggle"], legacyActions: ["v_light_amplification_on"] },
    { label: "System power", description: "See and toggle weapons, shields and engines separately.", field: "vehicle.state.power.weapons", actions: ["v_power_toggle_weapons", "v_power_toggle_shields", "v_power_toggle_thrusters"], kind: "power" },
    { label: "Quantum travel", description: "Track the drive, destination and travel progress.", field: "vehicle.state.quantum_travel.state", actions: [], fields: [
      ["vehicle.state.quantum_travel.state", "Drive state"],
      ["vehicle.state.quantum_travel.spool_ratio", "Spool"],
      ["vehicle.state.quantum_travel.calibration_ratio", "Calibration"],
      ["vehicle.state.quantum_travel.destination.display_name", "Destination"],
      ["vehicle.state.quantum_travel.eta_seconds", "ETA (s)"],
      ["vehicle.state.quantum_travel.remaining_distance_m", "Distance (m)"]
    ] },
    { label: "Thruster boost", description: "Monitor boost output and reserves.", field: "vehicle.state.flight.instruments.boost.engaged", actions: [], fields: [
      ["vehicle.state.flight.instruments.boost.engaged", "Engaged"],
      ["vehicle.state.flight.instruments.boost.output", "Output"],
      ["vehicle.state.flight.instruments.boost.reserves", "Reserves"],
      ["vehicle.state.flight.instruments.boost.critical", "Critical"]
    ] },
    { label: "Actor vitals", description: "Monitor health, blood oxygen, nutrition and other vital signs.", field: "actor.vitals.health.current", actions: [], fields: [
      ["actor.vitals.health.current", "Health"],
      ["actor.vitals.oxygen.current", "Blood oxygen"],
      ["actor.vitals.hunger.current", "Hunger"],
      ["actor.vitals.thirst.current", "Hydration"],
      ["actor.vitals.body_temperature.current", "Temperature (C)"],
      ["actor.vitals.heart_rate", "Heart rate (bpm)"]
    ], requires: [
      ["actor.vitals.health.max", "Health maximum"], ["actor.vitals.oxygen.max", "Blood oxygen maximum"],
      ["actor.vitals.hunger.max", "Hunger maximum"], ["actor.vitals.thirst.max", "Hydration maximum"]
    ] },
    { label: "Fuel reserves", description: "Monitor hydrogen and quantum fuel.", field: "vehicle.state.flight.instruments.hydrogen_fuel", actions: [], fields: [
      ["vehicle.state.flight.instruments.hydrogen_fuel", "Hydrogen"],
      ["vehicle.state.flight.instruments.quantum_fuel", "Quantum"]
    ] },
    { label: "Vehicle condition", description: "Monitor overall health and shield strength.", field: "vehicle.state.health", actions: [], fields: [
      ["vehicle.state.health", "Hull and items"],
      ["vehicle.state.shields.level", "Shield level"],
      ["vehicle.state.shields.faces", "Shield faces", "list"]
    ] },
    { label: "Flight instruments", description: "Monitor speed, altitude, heading and G-force.", field: "vehicle.state.flight.instruments.speed", actions: [], fields: [
      ["vehicle.state.flight.instruments.speed", "Speed (m/s)"],
      ["vehicle.state.flight.instruments.altitude", "Altitude (m)"],
      ["vehicle.state.flight.instruments.radar_altitude", "Radar altitude (m)"],
      ["vehicle.state.flight.instruments.vertical_speed_indicator", "Vertical speed (m/s)"],
      ["vehicle.state.flight.instruments.heading", "Heading (degrees)"],
      ["vehicle.state.flight.instruments.g_meter.current", "G-force"],
      ["vehicle.state.flight.instruments.g_meter.max", "Peak G-force"]
    ] },
    { label: "Actor environment", description: "Monitor the atmosphere, radiation and gravity around you.", field: "actor.environment.external_temperature", actions: [], fields: [
      ["actor.environment.external_temperature", "External temperature (C)"],
      ["actor.environment.ambient_radiation_rate", "Radiation rate"],
      ["actor.environment.breathable_atmosphere", "Breathable atmosphere"],
      ["actor.vitals.gravity", "Gravity (G)"],
      ["actor.vitals.pressure", "Pressure (atm)"]
    ] },
    { label: "Tracked contract", description: "See the tracked contract, objective and progress.", field: "actor.state.tracked_contract.details.title", actions: [], fields: [
      ["actor.state.tracked_contract.details.title", "Contract"],
      ["actor.state.tracked_contract.details.giver_name", "Giver"],
      ["actor.state.tracked_contract.details.current_objective.text", "Objective"],
      ["actor.state.tracked_contract.details.objectives_completed", "Completed"],
      ["actor.state.tracked_contract.details.objectives_total", "Total"],
      ["actor.state.tracked_contract.details.ends_at_unix_ms", "Expires (UTC)"]
    ] }
  ];
  const starters = {
    flight: {
      name: "Flight deck",
      description: "Flight instruments, fuel, vehicle condition and essential ship controls.",
      presets: ["Flight instruments", "Fuel reserves", "Vehicle condition", "Landing gear", "Vehicle lights", "System power"]
    },
    actor: {
      name: "Life support",
      description: "Your vital signs and the environment around you.",
      presets: ["Actor vitals", "Actor environment"]
    },
    empty: { name: "My MFD", description: "Start with an empty page and choose every instrument yourself.", presets: [] }
  };
  const presetActionLabels = {
    v_lights: "Toggle", v_lights_on: "On", v_lights_off: "Off",
    v_toggle_landing_system: "Toggle", v_deploy_landing_system: "Deploy", v_retract_landing_system: "Retract",
    v_ifcs_gsafe_on: "On", v_ifcs_gsafe_off: "Off", v_ifcs_toggle_gforce_safety: "Toggle",
    v_ifcs_vector_decoupling_on: "Decoupling on", v_ifcs_vector_decoupling_off: "Decoupling off",
    v_ifcs_vector_decoupling_toggle: "Toggle",
    v_master_mode_cycle: "Cycle", v_master_mode_set_scm: "Set SCM",
    v_flight_advanced_hud_on: "On", v_flight_advanced_hud_toggle: "Toggle",
    v_light_amplification_on: "On", v_light_amplification_toggle: "Toggle",
    v_power_set_weapons_on: "On", v_power_set_weapons_off: "Off", v_power_toggle_weapons: "Toggle",
    v_power_toggle_shields: "Toggle", v_power_toggle_thrusters: "Toggle"
  };
  const presetBooleanLabels = {
    "Vehicle lights": ["On", "Off"],
    "G-safe": ["Active", "Inactive"],
    "Coupled flight": ["Coupled", "Decoupled"],
    "Advanced HUD": ["On", "Off"],
    "Flight light amplification": ["On", "Off"],
    "System power": ["On", "Off"]
  };
  const masterField = "vehicle.state.master_mode.mode";
  const hudScm = "vehicle.state.flight.settings.advanced_hud_enabled_scm";
  const hudNav = "vehicle.state.flight.settings.advanced_hud_enabled_nav";
  const powerFields = [
    ["vehicle.state.power.weapons", "Weapons"],
    ["vehicle.state.power.shield_generators", "Shield generator"],
    ["vehicle.state.power.shield_emitters", "Shield emitter"],
    ["vehicle.state.power.engines", "Engines"]
  ];
  function presetFields(preset) {
    return preset.kind === "hud" ? [[masterField, "Master mode"], [hudScm, "SCM"], [hudNav, "NAV"]] :
      preset.kind === "power" ? powerFields : preset.fields ?? [[preset.field, preset.label]];
  }
  function groupKind(tile) {
    if (tile.widget !== "combined") return null;
    const fields = tile.components.filter(item => item.widget === "value").map(item => item.field);
    const controls = tile.components.filter(item => item.widget === "action").map(item => item.action);
    if (tile.label === "Advanced HUD" && tile.components.length === 4 &&
        [masterField, hudScm, hudNav].every(field => fields.filter(value => value === field).length === 1) &&
        controls.length === 1 && controls[0] === "v_flight_advanced_hud_toggle") return "hud";
    if (tile.label === "System power" && tile.components.length === 7 &&
        powerFields.every(([field]) => fields.filter(value => value === field).length === 1) &&
        powerFields.slice(1, 3).every(([field]) =>
          !tile.components.find(item => item.field === field).format || tile.components.find(item => item.field === field).format === "auto") &&
        ["v_power_toggle_weapons", "v_power_toggle_shields", "v_power_toggle_thrusters"].every(action =>
          controls.filter(value => value === action).length === 1)) return "power";
    return null;
  }
  let getToken, repaint;
  let catalog = [], actions = [], actionLibrary = [], actionError = "", libraryError = "", fieldCatalogError = "", eventCatalogError = "", summaries = [], saved = null, draft = null, pageId = null;
  let actionFeedback = new Map(), actionPending = new Set(), selectedStarter = "flight";
  let cards = new Map(), groups = new Map(), busy = false, polling = false, etag = null, epoch = 0, viewVersion = 0;
  let tileId = null, tileParent = null, selectedGroup = null, preference = null;
  let preferenceWarning = "";
  let triggerEvents = [];
  const eventCursor = MfdPageTriggers.createCursor();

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
  function presetTile(preset) {
    const base = () => ({ id: uuid(), size: "normal", decimals: 2, format: "auto", rules: [] });
    return { ...base(), field: "", label: preset.label, widget: "combined", size: "wide", components: [
      ...presetFields(preset).map(([field, name, widget = "value"]) => ({ ...base(), field, label: name, widget })),
      ...preset.actions.map(action => ({ ...base(), field: "", label: actionLabel(action), widget: "action", action }))
    ] };
  }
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
  const actionLabel = name => readable(name.replace(/^v_/, ""));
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
    $("editor-actions").hidden = !editing;
    $("editor-toolbar").hidden = !editing;
    $("field-library").hidden = !editing;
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
    $("add-page").disabled = busy || (draft?.pages.length ?? 0) >= limits.pages;
    $("delete-page").disabled = busy || (draft?.pages.length ?? 0) <= 1;
    const index = draft?.pages.findIndex(item => item.id === pageId) ?? -1;
    $("page-before").disabled = busy || index <= 0;
    $("page-after").disabled = busy || index < 0 || index >= (draft?.pages.length ?? 0) - 1;
    document.querySelector(".workspace-body").classList.toggle("editing", editing);
    for (const input of document.querySelectorAll("#editor-toolbar input")) input.disabled = busy;
    for (const element of document.querySelectorAll(".tile-controls button, .combined-settings input, .combined-settings select, .combined-settings button, #field-results button, #preset-results button, #page-navigation button"))
      element.disabled = busy;
    for (const button of document.querySelectorAll("#action-results button"))
      button.disabled = busy || button.dataset.enabled !== "true";
  }
  async function run(operation) {
    if (busy) return;
    const active = document.activeElement;
    const focusTile = active?.closest("[data-tile-id]")?.dataset.tileId;
    const focusLabel = active?.getAttribute("aria-label");
    viewVersion++;
    busy = true;
    controls();
    try { await operation(); }
    catch (error) {
      notice(error.message, true);
      if (error.status === 412 && draft) $("conflict-actions").hidden = false;
    } finally {
      busy = false; controls(); repaint?.();
      if (focusTile && focusLabel && !$("tile-dialog").open) {
        const target = $("custom-cards").querySelector(`[data-tile-id="${CSS.escape(focusTile)}"] [aria-label="${CSS.escape(focusLabel)}"]`);
        const menu = target?.closest(".tile-menu");
        if (menu) menu.open = true;
        target?.focus();
      }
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
  function render() {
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
        if (draft && !window.confirm("Keep editing and switch pages? Changes remain in this unsaved draft.")) return;
        viewVersion++;
        pageId = item.id;
        render();
        remember();
      });
      $("page-navigation").append(button);
    }
    $("page-title").textContent = page()?.name ?? "Your flight deck";
    $("display-mode").textContent = draft ? "LAYOUT EDITOR / UNSAVED DRAFT" : "LIVE INSTRUMENTS";
    if (draft) {
      $("profile-name").value = draft.name;
      $("page-name").value = page().name;
    }
    renderTriggers();
    $("empty-display").hidden = !!page()?.tiles.length;
    $("empty-display").querySelector("h3").textContent = !current ? "Create your first MFD." : draft ? "Choose your instruments." : "This page is a blank canvas.";
    $("empty-display").querySelector("p").textContent = !current ? "Choose the data and controls that matter to you." :
      draft ? "Add a field, control or combined template from the library." : "Select Edit layout to add your own telemetry tiles.";
    $("empty-create").hidden = !!current;
    $("empty-edit").hidden = !current || !!draft;
    $("empty-add").hidden = !draft;
    $("library-jump").hidden = !draft;
    cards = new Map();
    groups = new Map();
    $("custom-cards").replaceChildren();
    if (!page()?.tiles.some(tile => tile.id === selectedGroup && tile.widget === "combined")) selectedGroup = null;
    for (const tile of page()?.tiles ?? []) $("custom-cards").append(renderCard(tile));
    controls();
    repaint?.();
  }

  function renderCard(tile, parent = null) {
      const card = node(parent ? "div" : "article", parent ? "combined-component" : "instrument size-" + tile.size);
      card.dataset.tileId = tile.id;
      card.dataset.widget = tile.widget;
      if (tile.widget === "combined") {
        card.classList.add("combined-card");
        card.append(node("span", "instrument-label", tile.label));
        if (draft) {
          const settings = node("div", "combined-settings");
          const name = node("input");
          name.value = tile.label;
          name.maxLength = 80;
          name.setAttribute("aria-label", "Combined card label");
          name.addEventListener("input", () => { if (!busy) tile.label = name.value; });
          const size = node("select");
          size.setAttribute("aria-label", "Combined card size");
          for (const value of ["normal", "wide", "large"]) size.append(new Option(readable(value), value));
          size.value = tile.size;
          size.addEventListener("change", () => { if (!busy) { tile.size = size.value; render(); } });
          const select = node("button", "", selectedGroup === tile.id ? "ADDING HERE" : "ADD COMPONENTS HERE");
          select.type = "button";
          select.setAttribute("aria-pressed", String(selectedGroup === tile.id));
          select.addEventListener("click", () => run(() => {
            selectedGroup = selectedGroup === tile.id ? null : tile.id;
            render(); renderLibrary();
          }));
          settings.append(name, size, select);
          card.append(settings);
        }
        const components = node("div", "combined-components");
        const kind = groupKind(tile);
        if (kind === "power" && !draft) {
          components.classList.add("power-components");
          for (const [title, fields, action] of [
            ["Weapons", [powerFields[0][0]], "v_power_toggle_weapons"],
            ["Shields", [powerFields[1][0], powerFields[2][0]], "v_power_toggle_shields"],
            ["Engines", [powerFields[3][0]], "v_power_toggle_thrusters"]
          ]) {
            const row = node("section", "power-row");
            row.append(node("span", "instrument-label", title));
            const values = node("div", "power-values");
            for (const field of fields) {
              const child = tile.components.find(item => item.field === field);
              const valueCard = renderCard(child, tile);
              if (fields.length > 1 || child.label.trim().toLowerCase() === title.toLowerCase())
                valueCard.classList.add("power-single-value");
              if (fields.length > 1 && field !== fields[0]) valueCard.hidden = true;
              values.append(valueCard);
            }
            row.append(values, renderCard(tile.components.find(child => child.action === action), tile));
            components.append(row);
          }
        } else {
          for (const child of tile.components) components.append(renderCard(child, tile));
        }
        card.append(components);
        const summary = node("span", "combined-summary");
        summary.id = "combined-summary-" + tile.id;
        summary.setAttribute("role", "status");
        card.append(summary);
        groups.set(tile.id, { tile, summary, kind });
        if (draft) addTileControls(card, tile);
        return card;
      }
      const compactAction = !!parent && tile.widget === "action";
      const value = compactAction ? null : node(tile.widget === "list" ? "div" : "strong", "instrument-value", "Unknown");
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
      if (draft) addTileControls(card, tile, parent);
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
        if (checkbox.checked)
          accepted = MfdPageTriggers.assign(draft.pages, pageId, type, (oldPage, newPage) =>
            window.confirm('Move "' + readable(type) + '" from "' + oldPage.name + '" to "' + newPage.name +
              '"? The old page will lose this trigger. Save display to publish the change.'));
        else page().trigger_events = (page().trigger_events ?? []).filter(event => event !== type);
        renderTriggers();
        controls();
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
        const gear = tile.action === "v_toggle_landing_system" && parent?.components.some(item => item.field === "vehicle.state.flight.state.gear")
          ? snapshot?.fields?.["vehicle.state.flight.state.gear"]?.value : null;
        const transitioning = gear === "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING" ||
          gear === "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING";
        actionButton.title = draft ? "Controls cannot be triggered while editing" : !online ? "Game disconnected" : !action ? actionError || "Action unavailable" :
          !action.enabled ? "Enable the matching field on the PC" :
          tile.hold_ms != null && !action.holdable ? "This action no longer supports holding" :
          transitioning ? "Landing gear is in transition" :
          busy || actionPending.has(tile.id) ? "Control busy" : "";
        actionButton.disabled = !!actionButton.title;
        const message = actionPending.has(tile.id) ? "SENDING" : actionFeedback.get(tile.id) ?? "";
        if (feedback.textContent !== message) feedback.textContent = message;
      }
      if (tile.widget === "action") {
        const available = actionButton && !actionButton.disabled;
        if (value) value.textContent = draft ? "CONTROL" : available ? "READY" : "UNAVAILABLE";
        meta.textContent = parent ? (!draft && online && !available ? actionButton?.title || "Action unavailable" : "") :
          draft ? "Configure before saving" : available ? "GAME ACTION" : actionButton?.title || "Action unavailable";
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
    }
    for (const { tile, summary, kind } of groups.values()) {
      if (kind === "power" && !draft) {
        const [generator, emitter] = powerFields.slice(1, 3).map(([field]) => snapshot?.fields?.[field]);
        const shield = cards.get(tile.components.find(component => component.field === powerFields[1][0]).id);
        const shieldFieldsSelected = powerFields.slice(1, 3).every(([field]) => selected.has(field));
        shield.card.dataset.color = "neutral";
        if (!shieldFieldsSelected || !generator || !emitter) {
          shield.value.textContent = shieldFieldsSelected ? "Unknown" : "Not selected";
          shield.meta.textContent = shieldFieldsSelected ? online ? "No value received" : "Waiting / offline" :
            "Enable both shield power fields in PC settings";
          shield.card.dataset.state = "unavailable";
        } else {
          const age = Number.isFinite(generator.age_ms) && Number.isFinite(emitter.age_ms)
            ? Math.max(generator.age_ms, emitter.age_ms) + elapsed : NaN;
          const valid = typeof generator.value === "boolean" && typeof emitter.value === "boolean";
          shield.value.textContent = !valid ? "Unknown" : generator.value !== emitter.value ? "Mixed" : generator.value ? "On" : "Off";
          const state = !online ? "OFFLINE / LAST KNOWN" : generator.last_known || emitter.last_known ? "LAST KNOWN" :
            !valid ? "UNKNOWN" : !Number.isFinite(age) ? "AGE UNKNOWN" : age >= 2000 ? "STALE" : "LIVE";
          shield.meta.textContent = state + " / " + ageText(age);
          shield.card.dataset.state = !valid ? "unavailable" : !online ? "offline" : generator.last_known || emitter.last_known ? "last-known" :
            !Number.isFinite(age) || age >= 2000 ? "stale" : "live";
          if (shield.value.textContent === "Mixed" && shield.card.dataset.state === "live") shield.card.dataset.color = "amber";
        }
      }
      if (kind === "hud" && !draft) {
        const mode = snapshot?.fields?.[masterField];
        const age = Number.isFinite(mode?.age_ms) ? mode.age_ms + elapsed : NaN;
        const current = online && selected.has(masterField) && mode && !mode.last_known && Number.isFinite(age) && age < 2000
          ? mode.value === "VEHICLE_MASTER_MODE_SCM" ? hudScm :
            mode.value === "VEHICLE_MASTER_MODE_NAVIGATION" ? hudNav : null
          : null;
        const modeEntry = cards.get(tile.components.find(component => component.field === masterField).id);
        const scmEntry = cards.get(tile.components.find(component => component.field === hudScm).id);
        const navEntry = cards.get(tile.components.find(component => component.field === hudNav).id);
        modeEntry.card.hidden = !!current;
        scmEntry.card.hidden = current !== hudScm;
        navEntry.card.hidden = current !== hudNav;
        if (!current) {
          modeEntry.value.textContent = "Mode unavailable";
          modeEntry.meta.textContent = !online ? "Game disconnected" : !selected.has(masterField)
            ? "Enable master mode on the PC" : !mode || mode.value == null ||
                mode.value === "VEHICLE_MASTER_MODE_UNSPECIFIED" || mode.last_known || !Number.isFinite(age) || age >= 2000
              ? "Waiting for a current master mode" : "HUD state is only available in SCM or NAV mode";
          modeEntry.card.dataset.state = "unavailable";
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
      renderLibrary();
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
    selectedGroup = tileParent = null;
    summaries = catalog = actions = actionLibrary = [];
    actionError = libraryError = "";
    fieldCatalogError = eventCatalogError = "";
    actionFeedback.clear();
    actionPending.clear();
    triggerEvents = [];
    resetEvents();
    etag = null;
    $("conflict-actions").hidden = true;
    $("tile-dialog").close();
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
    if (previous !== JSON.stringify([actions, actionLibrary, actionError, libraryError])) { renderLibrary(); render(); }
  }

  // Editor functions are kept separate from the telemetry paint path.
  function addTileControls(card, tile, parent = null) {
    const controls = node("div", "tile-controls");
    const menu = node("details", "tile-menu");
    const summary = node("summary", "", "Edit " + tile.label);
    menu.append(summary);
    const handle = node("button", "drag-handle", "MOVE / DRAG OR ARROW KEYS");
    handle.type = "button";
    handle.setAttribute("aria-label", "Move " + tile.label + " with drag or arrow keys");
    handle.addEventListener("keydown", event => {
      if (["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        run(() => moveTile(tile.id, ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1, parent));
      }
    });
    let drag = null;
    handle.addEventListener("pointerdown", event => {
      if (parent || busy || event.button !== 0) return;
      drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false, target: null };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", event => {
      if (!drag || drag.pointer !== event.pointerId) return;
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8 && !drag.moved) return;
      drag.moved = true;
      card.classList.add("dragging");
      for (const item of cards.values()) item.card.classList.remove("drop-target");
      const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-tile-id]");
      drag.target = target?.dataset.tileId ?? null;
      if (drag.target && drag.target !== tile.id) target.classList.add("drop-target");
    });
    const finish = event => {
      if (!drag || drag.pointer !== event.pointerId) return;
      const completed = drag;
      drag = null;
      card.classList.remove("dragging");
      for (const item of cards.values()) item.card.classList.remove("drop-target");
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      if (event.type !== "pointerup" || !completed.moved || !completed.target || completed.target === tile.id) return;
      run(() => {
        const tiles = page().tiles;
        const from = tiles.findIndex(item => item.id === tile.id);
        const to = tiles.findIndex(item => item.id === completed.target);
        if (from < 0 || to < 0) return;
        tiles.splice(to, 0, tiles.splice(from, 1)[0]);
        render();
        notice("Tile moved to position " + (to + 1) + ". Save to keep the new layout.");
      });
    };
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    if (!parent) controls.append(handle);
    for (const [text, title, action] of [
      ...(tile.widget === "combined" ? [] : [["SETUP", "Configure " + tile.label, () => openTile(tile, false, parent?.id)]]),
      ["LEFT", "Move " + tile.label + " earlier", () => moveTile(tile.id, -1, parent)],
      ["RIGHT", "Move " + tile.label + " later", () => moveTile(tile.id, 1, parent)],
      ["COPY", "Duplicate " + tile.label, () => {
        const tiles = parent ? parent.components : page().tiles;
        if (tiles.length >= (parent ? limits.components : limits.tiles)) throw new Error("This container has reached its tile limit.");
        const copy = clone(tile); copy.id = uuid();
        if (copy.components) for (const component of copy.components) component.id = uuid();
        tiles.push(copy); render();
      }],
      ["REMOVE", "Remove " + tile.label, () => {
        if (parent && parent.components.length === 1) throw new Error("A combined card must contain at least one component. Remove the card instead.");
        if (window.confirm("Remove this tile?")) {
          if (parent) parent.components = parent.components.filter(item => item.id !== tile.id);
          else page().tiles = page().tiles.filter(item => item.id !== tile.id);
          render();
        }
      }],
      ...(!parent && tile.widget !== "combined" ? [["COMBINE", "Create combined card with " + tile.label, () => {
        const index = page().tiles.findIndex(item => item.id === tile.id);
        const group = { id: uuid(), field: "", label: "Combined", widget: "combined", size: "wide", decimals: 2, format: "auto", rules: [], components: [tile] };
        page().tiles[index] = group;
        selectedGroup = group.id;
        render(); renderLibrary();
      }]] : []),
      ...(!parent && tile.widget !== "combined" && selectedGroup ? [["ADD TO GROUP", "Move " + tile.label + " to selected combined card", () => {
        const group = page().tiles.find(item => item.id === selectedGroup);
        if (!group || group.components.length >= limits.components) throw new Error("The combined card has reached its component limit.");
        group.components.push(tile);
        page().tiles = page().tiles.filter(item => item.id !== tile.id);
        render();
      }]] : [])
    ]) {
      const button = node("button", "", text);
      button.type = "button"; button.title = title; button.setAttribute("aria-label", title);
      button.addEventListener("click", () => run(action));
      controls.append(button);
    }
    menu.append(controls);
    card.append(menu);
  }
  function moveTile(id, delta, parent = null) {
    const tiles = parent ? parent.components : page().tiles;
    const index = tiles.findIndex(item => item.id === id);
    const next = index + delta;
    if (next >= 0 && next < tiles.length) {
      [tiles[index], tiles[next]] = [tiles[next], tiles[index]];
      render();
      notice("Tile moved to position " + (next + 1) + ". Save to keep the new layout.");
    }
  }
  function renderLibrary() {
    const query = $("field-search").value.toLowerCase().trim();
    $("preset-results").replaceChildren(node("h3", "", "COMBINED TEMPLATES"));
    const shared = new Set(catalog.map(field => field.path));
    let matches = 0;
    for (const preset of presets) {
      const fields = presetFields(preset);
      const needed = [...fields, ...(preset.requires ?? [])];
      if (query && !(preset.label + " " + preset.description + " " + preset.actions.join(" ") + " " +
          needed.flat().join(" ")).toLowerCase().includes(query)) continue;
      matches++;
      const card = node("article", "preset-item");
      const button = node("button", "field-item preset-add");
      button.type = "button";
      button.disabled = busy;
      const count = needed.filter(([path]) => shared.has(path)).length;
      button.append(node("strong", "", preset.label), node("span", "preset-description", preset.description),
        node("span", "preset-readiness", count + " / " + needed.length + " fields shared on PC / Add template"));
      button.addEventListener("click", () => {
        if (busy) return;
        if (page().tiles.length >= limits.tiles) { notice("This page has reached the 64 tile limit.", true); return; }
        const group = presetTile(preset);
        page().tiles.push(group);
        selectedGroup = group.id;
        render();
        notice("Added " + preset.label + " to this page. Save to keep it.");
      });
      const details = node("details", "preset-details");
      const summary = node("summary", "", "Fields and setup");
      summary.setAttribute("aria-label", "Fields and setup for " + preset.label);
      details.append(summary);
      const list = node("ul", "preset-fields");
      for (const [path, name] of needed) {
        const item = node("li", shared.has(path) ? "shared" : "not-shared");
        item.append(node("span", "preset-field-name", name + (shared.has(path) ? " / Shared" : " / Not shared")),
          node("code", "", path));
        list.append(item);
      }
      details.append(list);
      if (preset.requires?.length)
        details.append(node("p", "library-note", "Maximum fields are needed for percentage values."));
      if (preset.actions.length)
        details.append(node("p", "library-note", "Controls depend on the game and may not change the displayed state."));
      card.append(button, details);
      $("preset-results").append(card);
    }
    if (!matches) $("preset-results").append(node("p", "library-note", "No matching templates."));
    $("field-results").replaceChildren();
    if (fieldCatalogError)
      $("field-results").append(node("p", "library-note", "Field catalog unavailable: " + fieldCatalogError));
    let group = null, section = null;
    for (const field of [...catalog].sort((a, b) => a.path.localeCompare(b.path))) {
      if (query && !(field.path + " " + label(field.path)).toLowerCase().includes(query)) continue;
      const root = field.path.split(".")[0];
      if (root !== group) {
        group = root;
        section = node("div", "field-group");
        section.append(node("h3", "", readable(root)));
        $("field-results").append(section);
      }
      const button = node("button", "field-item");
      button.type = "button";
      button.disabled = busy;
      button.append(node("strong", "", label(field.path)), node("span", "", field.path));
      button.addEventListener("click", () => {
        if (busy) return;
        const targetGroup = page()?.tiles.find(tile => tile.id === selectedGroup);
        if (targetGroup ? targetGroup.components.length >= limits.components : page().tiles.length >= limits.tiles) {
          notice(targetGroup ? "This combined card has reached the 16 component limit." : "This page has reached the 64 tile limit.", true); return;
        }
        openTile({ id: uuid(), field: field.path, label: label(field.path), widget: field.repeated ? "list" : "value", size: "normal", decimals: 2, format: "auto", rules: [] }, true);
      });
      section.append(button);
    }
    if (!$("field-results").childElementCount)
      $("field-results").append(node("p", "library-note", catalog.length ? "No matching fields." : "Enable shared fields in gateway settings, then restart collection."));
    $("action-results").replaceChildren(node("h3", "", "GAME CONTROLS"));
    if (libraryError) $("action-results").append(node("p", "library-note", "Action library: " + libraryError));
    if (actionError) $("action-results").append(node("p", "library-note", "Live controls unavailable: " + actionError + " / Known controls remain available for editing."));
    for (const action of [...actionLibrary].sort((a, b) => (a.category + a.action_name).localeCompare(b.category + b.action_name))) {
      if (query && !(action.category + " " + action.action_name + " " + actionLabel(action.action_name)).toLowerCase().includes(query)) continue;
      const button = node("button", "field-item");
      button.type = "button";
      button.dataset.enabled = "true";
      button.disabled = busy;
      button.append(node("strong", "", actionLabel(action.action_name)), node("span", "",
        readable(action.category) + (!action.enabled ? " / Enable matching field on PC" : "")));
      button.addEventListener("click", () => {
        if (busy) return;
        const targetGroup = page()?.tiles.find(tile => tile.id === selectedGroup);
        if (targetGroup ? targetGroup.components.length >= limits.components : page().tiles.length >= limits.tiles) {
          notice(targetGroup ? "This combined card has reached the 16 component limit." : "This page has reached the 64 tile limit.", true); return;
        }
        openTile({ id: uuid(), field: "", label: actionLabel(action.action_name).slice(0, 80), widget: "action",
          size: "normal", decimals: 2, format: "auto", rules: [], action: action.action_name }, true);
      });
      $("action-results").append(button);
    }
  }
  function actionOptions(current) {
    const select = $("tile-action");
    select.replaceChildren(new Option("Choose a control", ""));
    for (const action of actionLibrary) {
      const option = new Option(actionLabel(action.action_name) + " / " + readable(action.category), action.action_name);
      select.append(option);
    }
    if (current && !actionLibrary.some(item => item.action_name === current))
      select.append(new Option(current + " (unavailable)", current));
    select.value = current ?? "";
    holdOptions();
  }
  function holdOptions() {
    const action = actionLibrary.find(item => item.action_name === $("tile-action").value);
    const show = $("tile-widget").value === "action" && (!!action?.holdable || !!$("tile-hold").value && !action);
    $("tile-hold").hidden = $("hold-label").hidden = !show;
    if (action && !action.holdable) $("tile-hold").value = "";
  }
  function widgetOptions() {
    const standalone = $("tile-widget").value === "action";
    $("tile-field").hidden = $("tile-field-label").hidden = standalone;
    $("tile-field").disabled = standalone;
    $("tile-field").required = !standalone;
    $("tile-action").hidden = $("tile-action-label").hidden = !standalone;
    $("action-note").hidden = !standalone;
    $("tile-action").disabled = !standalone;
    $("tile-action").required = standalone;
    const field = catalog.find(item => item.path === $("tile-field").value);
    const repeated = field?.repeated ?? (tileParent
      ? page()?.tiles.find(item => item.id === tileParent)?.components.find(item => item.id === tileId)
      : page()?.tiles.find(item => item.id === tileId))?.widget === "list";
    for (const option of $("tile-widget").options) option.disabled = standalone ? option.value !== "action" :
      option.value === "action" || (repeated ? option.value !== "list" : option.value === "list");
    if ($("tile-widget").selectedOptions[0].disabled) $("tile-widget").value = repeated ? "list" : "value";
    $("status-settings").hidden = $("tile-widget").value !== "status";
    for (const option of $("tile-format").options)
      option.disabled = standalone ? !["auto", "number"].includes(option.value) : !!field && (
        !["auto", "number"].includes(option.value) && !field.numeric ||
        option.value === "percent_max" && !field.maximum_field
      );
    if ($("tile-format").selectedOptions[0].disabled) $("tile-format").value = "auto";
    const chosen = $("tile-format").value;
    const mode = chosen === "auto" ? field?.display_format ?? "number" : chosen;
    $("format-note").textContent = mode === "percent_max"
      ? "Percentage needs a positive, matching " + (field?.maximum_field ?? "maximum field") + ". Enable that field in PC settings too."
      : mode === "percent_fraction" ? "A raw value of 0.75 is displayed as 75%."
      : mode === "percent" ? "A raw value of 75 is displayed as 75%."
      : mode === "timestamp_utc" ? "Unix milliseconds are displayed as a date and time in UTC."
      : "Values are displayed without percentage scaling. Status rules always match raw values.";
  }
  function addRule(rule = { value: "", label: "", color: "neutral" }) {
    if ($("status-rules").childElementCount >= 32) { $("tile-message").textContent = "At most 32 status rules are allowed."; return; }
    const row = node("div", "status-rule");
    for (const [name, text, maximum] of [["value", rule.value, 128], ["label", rule.label, 80]]) {
      const input = node("input");
      input.value = text; input.maxLength = maximum; input.placeholder = name === "value" ? "Raw value" : "Display label";
      input.setAttribute("aria-label", name === "value" ? "Status raw value" : "Status label");
      input.dataset.rule = name;
      row.append(input);
    }
    const select = node("select");
    select.setAttribute("aria-label", "Status color");
    for (const color of colors) select.append(new Option(readable(color), color));
    select.value = rule.color;
    const remove = node("button", "", "REMOVE");
    remove.type = "button"; remove.addEventListener("click", () => row.remove());
    row.append(select, remove); $("status-rules").append(row);
  }
  function openTile(tile, adding = false, parentId = null) {
    tileId = adding ? null : tile.id;
    tileParent = adding ? selectedGroup : parentId;
    $("tile-dialog").dataset.newId = tile.id;
    $("tile-field").replaceChildren();
    for (const field of catalog) $("tile-field").append(new Option(label(field.path) + " / " + field.path, field.path));
    if (tile.field && !catalog.some(field => field.path === tile.field))
      $("tile-field").append(new Option(tile.field + " (not selected on PC)", tile.field));
    $("tile-field").value = tile.field;
    $("tile-label").value = tile.label; $("tile-widget").value = tile.widget;
    $("tile-size").value = tile.size; $("tile-decimals").value = tile.decimals;
    $("tile-format").value = tile.format ?? "auto";
    $("tile-hold").value = tile.hold_ms ?? "";
    $("status-rules").replaceChildren();
    for (const rule of tile.rules) addRule(rule);
    $("tile-message").textContent = "";
    widgetOptions();
    actionOptions(tile.action);
    $("tile-dialog").showModal();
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
        if (!keys(tile, ["id", "field", "label", "widget", "size", "decimals", "format", "rules", "action", "hold_ms", "components"]) ||
            !(["action", "combined"].includes(tile.widget) ? tile.field === "" : text(tile.field, 1024)) || !text(tile.label, 80) ||
            !["value", "status", "list", "action", "combined"].includes(tile.widget) || !["normal", "wide", "large"].includes(tile.size) ||
            !["auto", "number", "percent_fraction", "percent", "percent_max"].includes(tile.format === undefined ? "auto" : tile.format) ||
            !Number.isInteger(tile.decimals) || tile.decimals < 0 || tile.decimals > 6 || !Array.isArray(tile.rules) ||
            tile.rules.length > 32 || tile.widget !== "status" && tile.rules.length ||
            tile.action !== undefined && (typeof tile.action !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(tile.action)) ||
            tile.widget === "action" && !tile.action ||
            tile.widget !== "action" && tile.action !== undefined ||
            ["action", "combined"].includes(tile.widget) && tile.format !== undefined && !["auto", "number"].includes(tile.format) ||
            tile.widget === "combined" && (component || !Array.isArray(tile.components) || !tile.components.length || tile.components.length > limits.components) ||
            tile.widget !== "combined" && tile.components !== undefined ||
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
    $("empty-add").addEventListener("click", () => { $("field-library").open = true; });
    $("library-jump").addEventListener("click", () => { $("field-library").open = true; });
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
      $("starter-dialog").close();
      render(); renderLibrary(); notice("Your layout is a draft. Save it to share it with your displays.");
    }).then(() => { if (draft) $("profile-name").focus(); }));
    $("edit-profile").addEventListener("click", () => run(async () => {
      const errors = await refreshCatalogs();
      if (!errors) return;
      if (errors.fieldError) throw new Error(errors.fieldError);
      saved = (await api("profiles/" + saved.id)).data;
      draft = clone(saved);
      renderLibrary(); render();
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
    $("profile-name").addEventListener("input", event => { if (draft) draft.name = event.target.value; });
    $("page-name").addEventListener("input", event => {
      if (!draft) return;
      page().name = event.target.value;
      $("page-title").textContent = page().name;
      const index = draft.pages.findIndex(item => item.id === pageId);
      $("page-navigation").children[index].textContent = String(index + 1).padStart(2, "0") + " / " + page().name;
      renderTriggers();
    });
    $("add-page").addEventListener("click", () => run(() => {
      const next = { id: uuid(), name: "Page " + (draft.pages.length + 1), tiles: [] };
      draft.pages.push(next); pageId = next.id; render();
    }));
    for (const [id, delta] of [["page-before", -1], ["page-after", 1]])
      $(id).addEventListener("click", () => run(() => {
        const index = draft.pages.findIndex(item => item.id === pageId);
        [draft.pages[index], draft.pages[index + delta]] = [draft.pages[index + delta], draft.pages[index]];
        render();
      }));
    $("delete-page").addEventListener("click", () => {
      if (!window.confirm("Delete this page, its tiles and its event triggers from the draft?")) return;
      run(() => { draft.pages = draft.pages.filter(item => item.id !== pageId); pageId = draft.pages[0].id; render(); });
    });
    $("field-search").addEventListener("input", renderLibrary);
    $("tile-field").addEventListener("change", widgetOptions);
    $("tile-widget").addEventListener("change", widgetOptions);
    $("tile-format").addEventListener("change", widgetOptions);
    $("tile-action").addEventListener("change", holdOptions);
    $("add-rule").addEventListener("click", () => addRule());
    $("cancel-tile").addEventListener("click", () => $("tile-dialog").close());
    $("tile-form").addEventListener("submit", event => {
      event.preventDefault();
      try {
        const tile = {
          id: tileId ?? $("tile-dialog").dataset.newId, field: $("tile-widget").value === "action" ? "" : $("tile-field").value,
          label: $("tile-label").value.trim(), widget: $("tile-widget").value,
          size: $("tile-size").value, decimals: Number($("tile-decimals").value), format: $("tile-format").value,
          rules: $("tile-widget").value === "status" ? [...$("status-rules").children].map(row => ({
            value: row.querySelector('[data-rule="value"]').value,
            label: row.querySelector('[data-rule="label"]').value.trim(), color: row.querySelector("select").value
          })) : []
        };
        if (tile.widget === "action") {
          tile.action = $("tile-action").value;
          if ($("tile-hold").value) tile.hold_ms = Number($("tile-hold").value);
          const action = actionLibrary.find(item => item.action_name === tile.action);
          if (action && tile.hold_ms != null && !action.holdable)
            throw new Error("This control does not support a hold duration.");
        }
        const next = clone(draft);
        const target = next.pages.find(item => item.id === pageId);
        const tiles = tileParent ? target.tiles.find(item => item.id === tileParent)?.components : target.tiles;
        if (!tiles) throw new Error("The selected combined card no longer exists.");
        if (tileId) {
          const index = tiles.findIndex(item => item.id === tileId);
          if (index < 0) throw new Error("The tile being edited no longer exists.");
          tiles[index] = tile;
        } else tiles.push(tile);
        validate(next); draft = next;
        $("tile-message").textContent = "";
        $("tile-dialog").close(); render();
        cards.get(tile.id)?.card.querySelector(".tile-menu > summary")?.focus();
      } catch (error) { $("tile-message").textContent = error.message; }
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
