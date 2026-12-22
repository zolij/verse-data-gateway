"use strict";

const MfdPresentation = (() => {
  function readable(text) {
    return text.replace(/^(VEHICLE_COMPONENT_DEPLOYMENT_STATE|VEHICLE_MASTER_MODE|ACTOR_LOCOMOTION_STATE|ACTOR_CREW_ROLE|ACTOR_OPERATOR_MODE|DOOR_OPEN_STATE|DOOR_LOCK_STATE|ANNUNCIATOR_STATE|VEHICLE_TYPE|COUNTERMEASURE_TYPE|GAME_EVENT_TYPE|QUANTUM_TRAVEL_STATE|GAME_STATE)_/, "")
      .replace(/_/g, " ").toLowerCase().replace(/\b\w/g, letter => letter.toUpperCase());
  }

  function validMaximum(maximum) {
    return typeof maximum === "number" && Number.isFinite(maximum) && maximum > 0;
  }

  function maximumValue(current, maximum) {
    return current && maximum && typeof current.updated_at === "string" &&
      current.updated_at === maximum.updated_at && current.last_known === maximum.last_known &&
      validMaximum(maximum.value) ? maximum.value : null;
  }

  function timestamp(value) {
    if (typeof value !== "number" && (typeof value !== "string" || !/^-?\d+$/.test(value))) return null;
    const milliseconds = Number(value);
    if (!Number.isSafeInteger(milliseconds)) return null;
    const date = new Date(milliseconds);
    return Number.isFinite(date.getTime()) ? date.toISOString().replace("T", " ").replace("Z", " UTC") : null;
  }

  function format(value, decimals, mode = "number", maximum = null, type = null) {
    if (!["number", "speed_kmh", "percent_fraction", "percent", "percent_max", "timestamp_utc"].includes(mode))
      throw new Error("Unsupported display format.");
    if (value === null || value === undefined) return "Unknown";
    if (Array.isArray(value)) return value.length ? value.map(item => format(item, decimals, mode, maximum, type)).join(" / ") : "None";
    if (mode === "timestamp_utc") return timestamp(value) ?? "Unavailable";
    if (typeof value === "number") {
      if (!Number.isFinite(value)) return "Unknown";
      if (mode === "percent_max" && !validMaximum(maximum)) return "Unavailable";
      const scaled = mode === "speed_kmh" ? value * 3.6 :
        mode === "percent" ? value / 100 : mode === "percent_max" ? value / maximum : value;
      if (!Number.isFinite(scaled)) return "Unavailable";
      const formatted = new Intl.NumberFormat(undefined, {
        style: mode === "number" || mode === "speed_kmh" ? "decimal" : "percent",
        maximumFractionDigits: decimals,
        ...(mode === "speed_kmh" ? { minimumFractionDigits: decimals } : {})
      }).format(scaled);
      return mode === "speed_kmh" ? formatted + " km/h" : formatted;
    }
    if (mode === "speed_kmh") return "Unavailable";
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (typeof value === "string") return value ? (type === "enum"
      ? readable(value).replace(/\b(?:Scm|Eva|Vtol|Hud|Ifcs|Uec)\b/g, match => match.toUpperCase()) : value) : "Empty";
    return "Unavailable";
  }

  return { readable, format, validMaximum, maximumValue, timestamp };
})();
