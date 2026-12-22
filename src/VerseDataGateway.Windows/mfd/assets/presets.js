"use strict";

const MfdPresets = (() => {
  const presets = [
    { label: "Vehicle lights", description: "See and toggle exterior lights.", field: "vehicle.state.lights_enabled", actions: ["v_lights"], legacyActions: ["v_lights_on", "v_lights_off"], size: "compact" },
    { label: "Landing gear", description: "See gear deployment and toggle it.", field: "vehicle.state.flight.state.gear", actions: ["v_toggle_landing_system"], legacyActions: ["v_deploy_landing_system", "v_retract_landing_system"], size: "compact" },
    { label: "G-safe", description: "See and toggle G-force protection.", field: "vehicle.state.flight.settings.ifcs_g_safe.active", actions: ["v_ifcs_toggle_gforce_safety"], legacyActions: ["v_ifcs_gsafe_on", "v_ifcs_gsafe_off"], size: "normal", fields: [
      ["vehicle.state.flight.settings.ifcs_g_safe.active", "G-safe"],
      ["vehicle.state.flight.settings.ifcs_g_safe.enabled", "Available"]
    ] },
    { label: "Coupled flight", description: "See and toggle coupled flight.", field: "vehicle.state.flight.settings.ifcs_coupled.active", actions: ["v_ifcs_vector_decoupling_toggle"], legacyActions: ["v_ifcs_vector_decoupling_on", "v_ifcs_vector_decoupling_off"], size: "normal", fields: [
      ["vehicle.state.flight.settings.ifcs_coupled.active", "Coupled flight"],
      ["vehicle.state.flight.settings.ifcs_coupled.enabled", "Available"]
    ] },
    { label: "Master mode", description: "See the current mode and spool status; cycle modes.", field: "vehicle.state.master_mode.mode", actions: ["v_master_mode_cycle"], legacyActions: ["v_master_mode_set_scm"], size: "normal", fields: [
      ["vehicle.state.master_mode.mode", "Master mode"],
      ["vehicle.state.master_mode.spooled", "Spooled"]
    ] },
    { label: "Advanced HUD", description: "Monitor SCM and NAV HUD settings; trigger the separate HUD control.", field: "vehicle.state.flight.settings.advanced_hud_enabled_scm", actions: ["v_flight_advanced_hud_toggle"], legacyActions: ["v_flight_advanced_hud_on"], kind: "hud", layout: "horizontal" },
    { label: "Flight light amplification", description: "See and toggle night vision for the occupied seat.", field: "vehicle.state.flight.settings.flight_light_amplification", actions: ["v_light_amplification_toggle"], legacyActions: ["v_light_amplification_on"], size: "compact", requires: [
      ["turret.light_amplification", "Turret light amplification"]
    ] },
    { label: "System power", description: "See and toggle weapons, shields and engines separately.", field: "vehicle.state.power.weapons", actions: ["v_power_toggle_weapons", "v_power_toggle_shields", "v_power_toggle_thrusters"], kind: "power", size: "full" },
    { label: "Quantum travel", description: "Track the drive, destination and travel progress.", field: "vehicle.state.quantum_travel.state", actions: [], size: "full", layout: "horizontal", fields: [
      ["vehicle.state.quantum_travel.state", "Drive state"],
      ["vehicle.state.quantum_travel.spool_ratio", "Spool"],
      ["vehicle.state.quantum_travel.calibration_ratio", "Calibration"],
      ["vehicle.state.quantum_travel.destination.display_name", "Destination"],
      ["vehicle.state.quantum_travel.eta_seconds", "ETA (s)"],
      ["vehicle.state.quantum_travel.remaining_distance_m", "Distance (m)"]
    ] },
    { label: "Thruster boost", description: "Monitor boost output and reserves.", field: "vehicle.state.flight.instruments.boost.engaged", actions: [], layout: "horizontal", fields: [
      ["vehicle.state.flight.instruments.boost.engaged", "Engaged"],
      ["vehicle.state.flight.instruments.boost.output", "Output", "value", "number"],
      ["vehicle.state.flight.instruments.boost.reserves", "Reserves", "value", "number"],
      ["vehicle.state.flight.instruments.boost.critical", "Critical"]
    ] },
    { label: "Actor vitals", description: "Monitor health, blood oxygen, nutrition and other vital signs.", field: "actor.vitals.health.current", actions: [], size: "full", layout: "horizontal", fields: [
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
    { label: "Fuel reserves", description: "Monitor hydrogen and quantum fuel.", field: "vehicle.state.flight.instruments.hydrogen_fuel", actions: [], size: "normal", layout: "horizontal", fields: [
      ["vehicle.state.flight.instruments.hydrogen_fuel", "Hydrogen"],
      ["vehicle.state.flight.instruments.quantum_fuel", "Quantum"]
    ] },
    { label: "Vehicle condition", description: "Monitor overall health and shield strength.", field: "vehicle.state.health", actions: [], layout: "horizontal", fields: [
      ["vehicle.state.health", "Hull and items"],
      ["vehicle.state.shields.level", "Shield level"],
      ["vehicle.state.shields.faces", "Shield faces", "list"]
    ] },
    { label: "Flight instruments", description: "Monitor speed, altitude, heading and G-force.", field: "vehicle.state.flight.instruments.speed", actions: [], size: "full", layout: "horizontal", fields: [
      ["vehicle.state.flight.instruments.speed", "Speed", "value", "speed_kmh", 1],
      ["vehicle.state.flight.instruments.altitude", "Altitude (m)"],
      ["vehicle.state.flight.instruments.radar_altitude", "Radar altitude (m)"],
      ["vehicle.state.flight.instruments.vertical_speed_indicator", "Vertical speed (m/s)"],
      ["vehicle.state.flight.instruments.heading", "Heading (degrees)"],
      ["vehicle.state.flight.instruments.g_meter.current", "G-force"],
      ["vehicle.state.flight.instruments.g_meter.max", "Peak G-force"]
    ] },
    { label: "Actor environment", description: "Monitor the atmosphere, radiation and gravity around you.", field: "actor.environment.external_temperature", actions: [], size: "full", layout: "horizontal", fields: [
      ["actor.environment.external_temperature", "External temperature (C)"],
      ["actor.environment.ambient_radiation_rate", "Radiation rate"],
      ["actor.environment.breathable_atmosphere", "Breathable atmosphere"],
      ["actor.vitals.gravity", "Gravity (G)"],
      ["actor.vitals.pressure", "Pressure (atm)"]
    ] },
    { label: "Tracked contract", description: "See the tracked contract, objective and progress.", field: "actor.state.tracked_contract.details.title", actions: [], size: "full", layout: "horizontal", fields: [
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
      presets: ["Flight instruments", "Vehicle condition", "Fuel reserves", "Landing gear", "Vehicle lights", "System power"]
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
    if (tile.label === "System power" && tile.components.length === 7 &&
        powerFields.every(([field]) => fields.filter(value => value === field).length === 1) &&
        powerFields.slice(1, 3).every(([field]) =>
          !tile.components.find(item => item.field === field).format || tile.components.find(item => item.field === field).format === "auto") &&
        ["v_power_toggle_weapons", "v_power_toggle_shields", "v_power_toggle_thrusters"].every(action =>
          controls.filter(value => value === action).length === 1)) return "power";
    return null;
  }
  const actionLabel = name => MfdPresentation.readable(name.replace(/^v_/, ""));
  function presetTile(preset, uuid) {
    const base = () => ({ id: uuid(), size: "normal", decimals: 2, format: "auto", rules: [] });
    return { ...base(), field: "", label: preset.label, widget: "combined", size: preset.size ?? "wide",
      ...(preset.layout ? { layout: preset.layout } : {}), components: [
      ...presetFields(preset).map(([field, name, widget = "value", format = "auto", decimals = 2]) =>
        ({ ...base(), field, label: name, widget, format, decimals })),
      ...preset.actions.map(action => ({ ...base(), field: "", label: actionLabel(action), widget: "action", action }))
    ] };
  }
  return { presets, starters, presetActionLabels, presetBooleanLabels, masterField, hudScm, hudNav, powerFields,
    presetFields, groupKind, presetTile, actionLabel };
})();
