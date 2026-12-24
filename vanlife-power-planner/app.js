import {
  MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F, LATEST_START_HOUR, MAX_BANK_AH, MAX_CHARGER_WATTS, STORAGE_EFFICIENCY_PCT,
  RENOGY_40, drivingSchedule, drivingTrial, drivingTargets,
  pickSize, batteryCapacityFactor, buildLoadProfile, chargerOutput, availableDriveWatts, prepareTrip, simulateTrip,
  sizeBatteryForTrip, backupCurrentLimited, backupDemand, backupRuntime, sizeBackup, currentDemand, canDischarge, daylightForMonth, validateSettings
} from './model.js?v=20261223-import';

const DEVICE_LIBRARY = [
  {
    id: "fridge",
    name: "12 V fridge",
    watts: 45,
    dutyFactor: 0.26,
    note: "Use the power draw while the compressor runs. It runs more often in a warm van, so the temperature around your fridge changes its daily use.",
    fixedDailyHours: 24,
    maxHours: 24,
    step: 0.5,
    defaultOn: true,
    defaultHours: 24
  },
  {
    id: "lights",
    name: "Cabin lights",
    watts: 12,
    dutyFactor: 1,
    note: "Switch LED or halogen and set daily runtime.",
    maxHours: 12,
    step: 0.5,
    defaultOn: true,
    defaultHours: 4,
    supportsLightType: true
  },
  {
    id: "induction",
    name: "Induction cooktop",
    watts: 1300,
    dutyFactor: 0.65,
    note: "The burner switches on and off. We assume it draws full power for 65% of your cooking time.",
    maxHours: 2,
    step: 0.1,
    defaultOn: false,
    defaultHours: 0.4
  },
  {
    id: "starlink",
    name: "Starlink",
    watts: 65,
    dutyFactor: 1,
    note: "Router + dish average draw.",
    maxHours: 24,
    step: 0.5,
    defaultOn: false,
    defaultHours: 3
  },
  {
    id: "ac",
    name: "Air conditioner",
    watts: 950,
    dutyFactor: 0.5,
    note: "We assume the compressor runs for half the time the air conditioner is on.",
    maxHours: 12,
    step: 0.25,
    defaultOn: false,
    defaultHours: 1
  },
  {
    id: "fan",
    name: "Vent fan",
    watts: 28,
    dutyFactor: 1,
    note: "Roof fan running draw varies by speed.",
    maxHours: 24,
    step: 0.5,
    defaultOn: true,
    defaultHours: 6
  },
  {
    id: "phones",
    name: "Phones & USB",
    watts: 20,
    dutyFactor: 1,
    note: "Two phones plus small USB gadgets.",
    maxHours: 10,
    step: 0.5,
    defaultOn: true,
    defaultHours: 2
  },
  {
    id: "laptop",
    name: "Laptop",
    watts: 70,
    dutyFactor: 1,
    note: "Count the time your laptop draws power from the van, including charging.",
    maxHours: 16,
    step: 0.5,
    defaultOn: true,
    defaultHours: 3
  },
  {
    id: "heaterFan",
    name: "Diesel heater",
    watts: 35,
    dutyFactor: 1,
    note: "Electrical running draw. Include the glow-plug demand in the startup watts.",
    maxHours: 14,
    step: 0.5,
    defaultOn: false,
    defaultHours: 6
  }
];

const CHEMISTRY = {
  lifepo4: { dod: 0.9, nominal: 12.8, charging: 14.2, maxChargeTemp: 122, dischargeMinTempF: -4, dischargeMaxTempF: 122, taperStartPct: 95 },
  agm: { dod: 0.5, nominal: 12, charging: 14.4, maxChargeTemp: null, dischargeMinTempF: 0, dischargeMaxTempF: 122, taperStartPct: 80 },
  nmc: { dod: 0.85, nominal: 12, charging: 14.2, maxChargeTemp: 113, dischargeMinTempF: -4, dischargeMaxTempF: 122, taperStartPct: 90 }
};

const DEFAULT_ASSUMPTIONS = {
  temperatureBaselineF: 35,
  panelSystemEfficiencyPct: 75,
  alternatorEfficiencyPct: 88,
  inverterEfficiencyPct: 92,
  dcEfficiencyPct: 95,
  inverterIdleWatts: 8,
  baseSunHours: 4.8,
  pvWattsApiKey: "DEMO_KEY",
  ledWatts: 12,
  halogenWatts: 40,
  fridgeDutyFactor: 0.26,
  fridgeReferenceAmbientF: 77,
  fridgeClimateLookbackYears: 10,
  fridgeDayWeight: 0.62,
  fridgeWarmSlope: 0.02,
  fridgeCoolSlope: 0.012,
  exposureMultipliers: {
    full: 1,
    partial: 0.72,
    minimal: 0.48
  }
};

const MONTH_OPTIONS = [
  { value: 1, label: "January" },
  { value: 2, label: "February" },
  { value: 3, label: "March" },
  { value: 4, label: "April" },
  { value: 5, label: "May" },
  { value: 6, label: "June" },
  { value: 7, label: "July" },
  { value: 8, label: "August" },
  { value: 9, label: "September" },
  { value: 10, label: "October" },
  { value: 11, label: "November" },
  { value: 12, label: "December" }
];

const DEFAULT_COMPONENT_TIERS = {
  batteryAh: [100, 200, 300, 400, 560, 600, 800, 1000, 1200, 1400, 1600, 1800],
  solarWatts: [100, 200, 300, 400, 500, 600, 700, 800, 1000, 1200, 1400, 1600, 1800],
  solarChargerAmps: [20, 30, 40, 50, 60, 80, 100, 120, 150],
  alternatorWatts: [300, 500, 700, 900, 1200, 1500, 1800, 2200, 2600, 3000],
  shoreAmps: [20, 30, 40, 50, 60, 80, 100, 120],
  inverterWatts: [600, 1000, 1200, 1500, 2000, 2500, 3000, 4000]
};
const PLAN_STORAGE_KEY = "vanlife-power-plan-v2";
const BUILTIN_IDS = new Set(DEVICE_LIBRARY.map(device => device.id));
const LOAD_DEFAULTS = {
  fridge: { startHour: 0, powerPath: 'dc' }, lights: { startHour: 18, powerPath: 'dc' },
  induction: { startHour: 18, powerPath: 'ac' }, starlink: { startHour: 9, powerPath: 'ac' },
  ac: { startHour: 21, powerPath: 'ac' }, fan: { startHour: 18, powerPath: 'dc' },
  phones: { startHour: 18, powerPath: 'usb' }, laptop: { startHour: 9, powerPath: 'ac' },
  heaterFan: { startHour: 22, powerPath: 'dc' }
};

const LOAD_GROUPS = [
  { id: 'kitchen', name: 'Kitchen', devices: ['fridge', 'induction'],
    icon: 'M3 10h18l-2 8a2 2 0 0 1-2 1.5H7A2 2 0 0 1 5 18Zm-2 2h2m18 0h2M4 7h16M10 4h4' },
  { id: 'climate', name: 'Climate', devices: ['fan', 'heaterFan', 'ac'],
    icon: 'M3 8h11a3 3 0 1 0-3-3M2 12h17a2.5 2.5 0 1 0-2.5-2.5M4 16h9a3 3 0 1 1-3 3' },
  { id: 'electronics', name: 'Electronics', devices: ['phones', 'laptop', 'starlink'],
    icon: 'M7 8v4a5 5 0 0 0 10 0V8ZM5 8h14M9 3v5m6-5v5m-3 9v5' },
  { id: 'lighting', name: 'Lighting', devices: ['lights'],
    icon: 'M9 16c0-4-4-3-4-8a7 7 0 0 1 14 0c0 5-4 4-4 8ZM9 19h6m-5 3h4' },
  { id: 'custom', name: 'Other appliances', devices: [], icon: 'M12 3v18M3 12h18' }
];

const PRESETS = {
  weekender: {
    loads: {
      fridge: { enabled: true },
      lights: { enabled: true, hours: 4, lightType: "led" },
      fan: { enabled: true, hours: 6 },
      phones: { enabled: true, hours: 2 },
      laptop: { enabled: true, hours: 3 },
      heaterFan: { enabled: false, hours: 3 },
      starlink: { enabled: false, hours: 1 },
      ac: { enabled: false, hours: 1 },
      induction: { enabled: false, hours: 0.2 }
    },
    solar: {
      enabled: true,
      watts: 300,
      efficiencyPct: 75,
      exposure: "full"
    },
    solarPrecision: {
      enabled: false,
      month: 7,
      lat: 39.7392,
      lon: -104.9903,
      hasPinned: false
    },
    fridgeAverageTempF: 77,
    fridgePrecision: {
      enabled: false,
      month: 7,
      lat: 39.7392,
      lon: -104.9903,
      elevationFt: 5200,
      hasPinned: false
    },
    alternator: {
      enabled: true,
      outputAmps: 50,
      driveHoursDay: 0.8
    },
    autonomyDays: 2,
    chemistry: "lifepo4",
    voltage: 12,
    installedAh: 400
  },
  remote: {
    loads: {
      fridge: { enabled: true },
      lights: { enabled: true, hours: 5, lightType: "led" },
      fan: { enabled: true, hours: 8 },
      phones: { enabled: true, hours: 3 },
      laptop: { enabled: true, hours: 8 },
      heaterFan: { enabled: true, hours: 4 },
      starlink: { enabled: true, hours: 8 },
      ac: { enabled: false, hours: 1.5 },
      induction: { enabled: true, hours: 0.5 }
    },
    solar: {
      enabled: true,
      watts: 600,
      efficiencyPct: 76,
      exposure: "partial"
    },
    solarPrecision: {
      enabled: false,
      month: 7,
      lat: 36.1699,
      lon: -115.1398,
      hasPinned: false
    },
    fridgeAverageTempF: 85,
    fridgePrecision: {
      enabled: false,
      month: 7,
      lat: 36.1699,
      lon: -115.1398,
      elevationFt: 2200,
      hasPinned: false
    },
    alternator: {
      enabled: true,
      outputAmps: 60,
      driveHoursDay: 0.6
    },
    autonomyDays: 3,
    chemistry: "lifepo4",
    voltage: 12,
    installedAh: 620
  },
  fulltime: {
    loads: {
      fridge: { enabled: true },
      lights: { enabled: true, hours: 6, lightType: "led" },
      fan: { enabled: true, hours: 10 },
      phones: { enabled: true, hours: 3 },
      laptop: { enabled: true, hours: 6 },
      heaterFan: { enabled: true, hours: 8 },
      starlink: { enabled: true, hours: 5 },
      ac: { enabled: false, hours: 2 },
      induction: { enabled: true, hours: 0.7 }
    },
    solar: {
      enabled: true,
      watts: 800,
      efficiencyPct: 74,
      exposure: "partial"
    },
    solarPrecision: {
      enabled: false,
      month: 8,
      lat: 44.9778,
      lon: -93.265,
      hasPinned: false
    },
    fridgeAverageTempF: 80,
    fridgePrecision: {
      enabled: false,
      month: 8,
      lat: 44.9778,
      lon: -93.265,
      elevationFt: 830,
      hasPinned: false
    },
    alternator: {
      enabled: true,
      outputAmps: 80,
      driveHoursDay: 1
    },
    autonomyDays: 4,
    chemistry: "lifepo4",
    voltage: 12,
    installedAh: 860
  }
};

const COMPONENT_KEYS = [
  "batteryAh",
  "solarWatts",
  "solarChargerAmps",
  "alternatorWatts",
  "shoreAmps",
  "inverterWatts"
];

const MANUAL_SELECT_CONFIG = [
  {
    key: "batteryAh",
    selectId: "manualBatteryAh",
    tierKey: "batteryAh",
    unit: "Ah",
    includeZero: false
  },
  {
    key: "solarWatts",
    selectId: "manualSolarWatts",
    tierKey: "solarWatts",
    unit: "W",
    includeZero: true
  },
  {
    key: "solarChargerAmps",
    selectId: "manualSolarChargerAmps",
    tierKey: "solarChargerAmps",
    unit: "A MPPT",
    includeZero: true
  },
  {
    key: "alternatorWatts",
    selectId: "manualAlternatorWatts",
    tierKey: "alternatorWatts",
    unit: "W DC-DC",
    includeZero: true
  },
  {
    key: "shoreAmps",
    selectId: "manualShoreAmps",
    tierKey: "shoreAmps",
    unit: "A",
    includeZero: true
  },
  {
    key: "inverterWatts",
    selectId: "manualInverterWatts",
    tierKey: "inverterWatts",
    unit: "W pure sine",
    includeZero: true
  }
];

function cloneValue(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value));
}

const state = {
  loads: {},
  solar: {
    enabled: true,
    watts: 300,
    efficiencyPct: 75,
    exposure: "full"
  },
  solarPrecision: {
    enabled: false,
    month: 7,
    lat: 39.7392,
    lon: -104.9903,
    hasPinned: false,
    status: "idle",
    monthlySunHours: null,
    error: "",
    lastFetchedKey: ""
  },
  fridgeAverageTempF: 77,
  fridgeNightTempF: null,
  fridgeTempUnit: "f",
  fridgePrecision: {
    enabled: false,
    month: 7,
    lat: 39.7392,
    lon: -104.9903,
    elevationFt: 5200,
    hasPinned: false
  },
  alternator: {
    enabled: true,
    outputAmps: 50,
    driveHoursDay: 1
  },
  autonomyDays: 2,
  chemistry: "lifepo4",
  voltage: 12,
  installedAh: 400,
  assumptions: cloneValue(DEFAULT_ASSUMPTIONS),
  componentTiers: cloneValue(DEFAULT_COMPONENT_TIERS),
  componentMode: "auto",
  manualComponents: {
    batteryAh: "auto",
    solarWatts: "auto",
    solarChargerAmps: "auto",
    alternatorWatts: "auto",
    shoreAmps: "auto",
    inverterWatts: "auto"
  },
  activePreset: "weekender"
};
state.trip = {
  days: 7, startSocPct: 90, reservePct: 20, batteryTempF: 77, healthPct: 100,
  nominalVoltage: 12.8, chargeVoltage: 14.2, maxChargeAmps: 100, maxDischargeAmps: 200,
  batteryTempCapacityPct: null, chargeEfficiencyPct: null, chargeCutoffF: 41, chargeMaxTempF: 122,
  powerLoadsDuringLockout: false, daylightHours: 12, inverterOnHours: 0, inverterSurgeWatts: null, shoreAmps: 20,
  dischargeMinTempF: -4, dischargeMaxTempF: 122, taperStartPct: 95, peukertExponent: 1.25,
  batterySurgeAmps: null, startupSeconds: null, surgeRatingSeconds: null, vehicleMaxWatts: null,
  autoDaylight: true, linkClimate: false, interiorOffsetF: 0, nmcVerified: false,
  roofSolarMax: 800, schedule: []
};

const loadUiMap = new Map();
const uiSetters = {};
const manualSelectSetters = {};
let setSolarToggleUi = () => {};
let setAlternatorToggleUi = () => {};
let setChargerUnitUi = () => {};
let setExposureUi = () => {};
let setComponentModeUi = () => {};
let precisionMap = null;
let precisionMarker = null;
let activeMapContext = "fridge";
let solarRequestNonce = 0;
let fridgeElevationStatus = "idle";
let fridgeElevationRequestNonce = 0;
let fridgeClimateStatus = "idle";
let fridgeClimateError = "";
let fridgeClimateDayTempF = null;
let fridgeClimateNightTempF = null;
let fridgeClimateYearsRange = "";
let fridgeClimateRequestNonce = 0;
let fridgeClimateDebounceTimer = null;
let fridgeClimateLastRequestAt = 0;
const fridgeClimateCache = new Map();
let initializing = true;
let applyingPreset = false;
// inputPlan follows the saved controls. lastPlan follows the visible forecast,
// including the hourly cursor, results, and the chart's resize observer.
let inputPlan = null;
let lastPlan = null;
let savedPlanTimer = null;
let previewingShare = false;
let scenarioBaseline = null;
let activeScenario = '';
let undoPlan = null;
let drivingUndo = null;
let drivePreview = null;
let showDriving = false;
let undoScenario = null;
let inspectedHour = 'end';
let invalidField = null;
let mapReturnFocus = null;
let presetSignature = '';
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function byId(id) {
  return document.getElementById(id);
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function safeLocalStorageGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch (_) {
    return null;
  }
}

function safeLocalStorageSet(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (_) {
    return false;
  }
}

function toPositiveNumber(value, fallback) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

function formatEnergy(wh) {
  if (Math.abs(wh) >= 1000) {
    return `${formatValue(wh / 1000)} kWh`;
  }

  if (Math.abs(wh) < 1 && Math.abs(wh) >= 1e-7) return `${Number(wh.toPrecision(2))} Wh`;
  return `${formatValue(wh, 2)} Wh`;
}

function formatValue(value, decimals = 3) {
  return String(Number(value.toFixed(decimals)));
}

function formatRuntime(hours) {
  if (!Number.isFinite(hours)) return "No consumption";
  return hours < 24 ? `${formatValue(hours, 2)} hr` : `${formatValue(hours / 24, 2)} days`;
}

function friendlyDuration(hours) {
  if (hours < 1) return hours < 1 / 60 ? 'under a minute' : `about ${Math.round(hours * 60)} min`;
  const days = Math.floor(Math.round(hours) / 24);
  const remainder = Math.round(hours) % 24;
  const parts = [];
  if (days) parts.push(`${days} ${days === 1 ? 'day' : 'days'}`);
  if (remainder) parts.push(`${remainder} ${remainder === 1 ? 'hour' : 'hours'}`);
  return 'about ' + parts.join(' and ');
}

function formatTripTime(hour) {
  if (hour === 0) return 'At trip start';
  const minutes = Math.floor(hour * 60 + 1e-7);
  const time = [Math.floor(minutes / 60) % 24, minutes % 60].map(value => String(value).padStart(2, '0')).join(':');
  return `Day ${Math.floor(minutes / 1440) + 1}, ${time}`;
}

function monthLabel(monthValue) {
  const month = MONTH_OPTIONS.find((entry) => entry.value === Number(monthValue));
  return month ? month.label : "Unknown";
}

function getDeviceWatts(device, loadConfig) {
  if (loadConfig.customWatts !== null && loadConfig.customWatts !== undefined) {
    return loadConfig.customWatts;
  }

  if (device.id === "lights") {
    return loadConfig.lightType === "halogen"
      ? state.assumptions.halogenWatts
      : state.assumptions.ledWatts;
  }

  return device.watts;
}

function getDeviceDutyFactor(device) {
  if (state.loads[device.id]?.customDutyFactor != null) return state.loads[device.id].customDutyFactor;
  if (device.id === "fridge") {
    return state.assumptions.fridgeDutyFactor;
  }

  return device.dutyFactor;
}

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function fahrenheitToCelsius(tempF) {
  return ((tempF - 32) * 5) / 9;
}

function celsiusToFahrenheit(tempC) {
  return (tempC * 9) / 5 + 32;
}

function getFridgeTempSliderBounds() {
  return { min: getFridgeTempSliderValue(MIN_FRIDGE_TEMP_F), max: getFridgeTempSliderValue(MAX_FRIDGE_TEMP_F) };
}

function getFridgeTempSliderValue(tempF) {
  return state.fridgeTempUnit === "c" ? fahrenheitToCelsius(tempF) : tempF;
}

function parseFridgeTempSliderValue(value) {
  const numeric = Number(value);
  return clamp(state.fridgeTempUnit === "c" ? celsiusToFahrenheit(numeric) : numeric, MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F);
}

function formatFridgeTemperature(tempF) {
  return `${formatValue(getFridgeTempSliderValue(tempF), 1)}°${state.fridgeTempUnit.toUpperCase()}`;
}

function inferNightTemperature(dayTempF) {
  // Hotter days typically cool less overnight in vans/parking areas.
  const swing = clamp(10 + (dayTempF - 60) * 0.12, 6, 24);
  return Math.max(dayTempF - swing, MIN_FRIDGE_TEMP_F);
}

function fridgeDutyAtTemp(tempF) {
  const referenceAmbientF = state.assumptions.fridgeReferenceAmbientF;
  const baseDuty = state.assumptions.fridgeDutyFactor;
  const deltaF = tempF - referenceAmbientF;
  const warmSlope = state.assumptions.fridgeWarmSlope;
  const coolSlope = state.assumptions.fridgeCoolSlope;

  if (deltaF <= 0) {
    // Below reference: linear decrease in duty
    return clamp(baseDuty * (1 + deltaF * coolSlope), 0, 1);
  }

  // Above reference: quadratic increase — compressors run disproportionately
  // harder as ambient rises well above the reference point.
  const linearPart = deltaF * warmSlope;
  const quadraticPart = (deltaF * deltaF) * warmSlope * 0.015;
  return clamp(baseDuty * (1 + linearPart + quadraticPart), 0, 1);
}

function estimateDaytimeTemperatureFromPrecision() {
  const precision = state.fridgePrecision;
  const month = Number(precision.month);
  const lat = Number(precision.lat);
  const elevationFt = precision.elevationFt ?? 0;
  const monthAngle = ((month - 1) / 12) * Math.PI * 2;
  const seasonalPeak = lat >= 0 ? ((7 - 1) / 12) * Math.PI * 2 : 0;
  const latAbs = Math.abs(lat);

  const annualMeanHigh = 88 - latAbs * 0.65 - (elevationFt / 1000) * 3.6;
  const seasonalAmplitude = clamp(2 + latAbs * 0.6, 2, 35);
  const seasonalOffset = seasonalAmplitude * Math.cos(monthAngle - seasonalPeak);

  return clamp(annualMeanHigh + seasonalOffset, MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F);
}

function mapSelectionSummary(context = "fridge") {
  const precision = context === "solar" ? state.solarPrecision : state.fridgePrecision;
  if (!precision.hasPinned) {
    return "No map point selected yet.";
  }

  if (context === "solar") {
    return `Pinned: ${precision.lat.toFixed(4)}, ${precision.lon.toFixed(4)}`;
  }

  if (fridgeElevationStatus === "loading") {
    return "Pinned: estimating elevation...";
  }

  if (fridgeElevationStatus === "error") {
    return "Pinned. Elevation lookup unavailable.";
  }

  return precision.elevationFt == null ? "Pinned." : `Pinned: at ${Math.round(precision.elevationFt).toLocaleString()} ft`;
}

function resetFridgeClimateState() {
  cancelFridgeClimateResolve();
  fridgeClimateRequestNonce += 1;
  fridgeElevationRequestNonce += 1;
  fridgeClimateStatus = "idle";
  fridgeClimateError = "";
  fridgeClimateDayTempF = null;
  fridgeClimateNightTempF = null;
  fridgeClimateYearsRange = "";
}

function cancelFridgeClimateResolve() {
  if (fridgeClimateDebounceTimer !== null) {
    window.clearTimeout(fridgeClimateDebounceTimer);
    fridgeClimateDebounceTimer = null;
  }
}

function scheduleFridgeClimateResolve(delayMs = 450) {
  cancelFridgeClimateResolve();
  fridgeClimateRequestNonce += 1;
  fridgeClimateStatus = 'loading';
  fridgeClimateDayTempF = null;
  fridgeClimateNightTempF = null;
  fridgeClimateDebounceTimer = window.setTimeout(() => {
    fridgeClimateDebounceTimer = null;
    resolveFridgeClimateFromPrecision();
  }, delayMs);
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function buildFridgeClimateCacheKey(lat, lon, startYear, endYear) {
  return `${lat.toFixed(6)},${lon.toFixed(6)}|${startYear}-${endYear}`;
}

function parseFridgeClimatePayload(payload, month, startYear, endYear) {
  const daily = payload?.daily;
  const dates = Array.isArray(daily?.time) ? daily.time : [];
  const highs = Array.isArray(daily?.temperature_2m_max) ? daily.temperature_2m_max : [];
  const lows = Array.isArray(daily?.temperature_2m_min) ? daily.temperature_2m_min : [];

  if (dates.length === 0 || dates.length !== highs.length || highs.length !== lows.length ||
      (payload.daily_units && ['temperature_2m_max', 'temperature_2m_min'].some(key => payload.daily_units[key] !== '°F'))) {
    throw new Error("Climate data format was invalid.");
  }

  const seenDates = new Set();
  let highTotal = 0;
  let lowTotal = 0;

  for (let i = 0; i < dates.length; i += 1) {
    const date = dates[i];
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || seenDates.has(date)) continue;
    const year = Number(date.slice(0, 4));
    if (year < startYear || year > endYear || Number(date.slice(5, 7)) !== month) continue;
    const high = highs[i];
    const low = lows[i];
    if (!Number.isFinite(high) || !Number.isFinite(low) || low > high) continue;
    seenDates.add(date);
    highTotal += high;
    lowTotal += low;
  }

  const count = seenDates.size;
  if (count < 10) {
    throw new Error("Not enough monthly climate samples.");
  }

  return {
    dayTempF: highTotal / count,
    nightTempF: lowTotal / count,
    startYear,
    endYear,
    sampleCount: count
  };
}

async function fetchFridgeMonthlyClimateAverages(lat, lon, month) {
  const lookbackYears = clamp(
    Math.round(toPositiveNumber(state.assumptions.fridgeClimateLookbackYears, 10)),
    3,
    30
  );
  const currentYear = new Date().getUTCFullYear();
  const endYear = Math.max(2000, currentYear - 1);
  const startYear = endYear - lookbackYears + 1;
  const baseUrl = "https://archive-api.open-meteo.com/v1/archive";

  const requestParams = {
    latitude: lat.toFixed(6),
    longitude: lon.toFixed(6),
    start_date: `${startYear}-01-01`,
    end_date: `${endYear}-12-31`,
    daily: "temperature_2m_max,temperature_2m_min",
    temperature_unit: "fahrenheit",
    timezone: "auto"
  };

  const cacheKey = buildFridgeClimateCacheKey(lat, lon, startYear, endYear);
  const cached = fridgeClimateCache.get(cacheKey);
  if (cached) {
    return parseFridgeClimatePayload(cached, month, startYear, endYear);
  }

  const minIntervalMs = 1100;
  const elapsed = Date.now() - fridgeClimateLastRequestAt;
  if (elapsed < minIntervalMs) {
    await sleep(minIntervalMs - elapsed);
  }

  let lastStatus = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const params = new URLSearchParams({
      ...requestParams,
      ...(attempt === 0 ? { models: "era5" } : {})
    });

    fridgeClimateLastRequestAt = Date.now();
    const response = await fetchWithTimeout(`${baseUrl}?${params.toString()}`);
    if (response.ok) {
      const payload = await response.json();
      const parsed = parseFridgeClimatePayload(payload, month, startYear, endYear);
      fridgeClimateCache.set(cacheKey, payload);
      return parsed;
    }

    lastStatus = response.status;
    if (lastStatus === 429) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const waitMs =
        Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : 1200 * Math.pow(2, attempt);
      if (attempt < 2 && waitMs <= 10000) await sleep(waitMs + Math.random() * 250);
      else break;
      continue;
    }
  }

  if (lastStatus === 429) {
    throw new Error("Rate limited by climate API (429). Try again in about 30 seconds.");
  }

  throw new Error(`HTTP ${lastStatus || "request-failed"}`);
}

async function resolveFridgeClimateFromPrecision() {
  cancelFridgeClimateResolve();

  if (!state.fridgePrecision.enabled || !state.fridgePrecision.hasPinned) {
    resetFridgeClimateState();
    updateLoadCard("fridge");
    return false;
  }

  const requestId = ++fridgeClimateRequestNonce;
  fridgeClimateStatus = "loading";
  fridgeClimateError = "";
  fridgeClimateDayTempF = null;
  fridgeClimateNightTempF = null;
  fridgeClimateYearsRange = "";
  updateLoadCard("fridge");
  calculate();

  try {
    const climate = await fetchFridgeMonthlyClimateAverages(
      state.fridgePrecision.lat,
      state.fridgePrecision.lon,
      state.fridgePrecision.month
    );
    if (requestId !== fridgeClimateRequestNonce) {
      return false;
    }

    fridgeClimateDayTempF = climate.dayTempF;
    fridgeClimateNightTempF = climate.nightTempF;
    fridgeClimateYearsRange = `${climate.startYear}-${climate.endYear}`;
    fridgeClimateStatus = "ready";
    fridgeClimateError = "";
  } catch (error) {
    if (requestId !== fridgeClimateRequestNonce) {
      return false;
    }

    fridgeClimateStatus = "error";
    fridgeClimateError = error instanceof Error ? error.message : "Climate lookup failed.";
  }

  updateLoadCard("fridge");
  calculate();
  return fridgeClimateStatus === "ready";
}

async function fetchElevationFeet(lat, lon) {
  const params = new URLSearchParams({
    latitude: lat.toFixed(6),
    longitude: lon.toFixed(6)
  });
  const response = await fetchWithTimeout(`https://api.open-meteo.com/v1/elevation?${params.toString()}`);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const payload = await response.json();
  const elevationMeters = Array.isArray(payload?.elevation) ? payload.elevation[0] : payload?.elevation;

  if (!Number.isFinite(elevationMeters)) {
    throw new Error("No elevation returned.");
  }

  return elevationMeters / 0.3048;
}

async function resolveFridgeElevationFromPin(lat, lon) {
  const requestId = ++fridgeElevationRequestNonce;
  fridgeElevationStatus = "loading";
  updateLoadCard("fridge");
  updateMapSelectionLabel();

  try {
    const elevationFt = await fetchElevationFeet(lat, lon);
    if (requestId !== fridgeElevationRequestNonce) {
      return;
    }
    if (elevationFt < -1600 || elevationFt > 30000) throw new Error('Elevation out of range.');
    state.fridgePrecision.elevationFt = elevationFt;
    fridgeElevationStatus = "ready";
  } catch {
    if (requestId !== fridgeElevationRequestNonce) {
      return;
    }
    fridgeElevationStatus = "error";
  }

  updateLoadCard("fridge");
  updateMapSelectionLabel();
  calculate();
}

function getSolarSunHoursModel() {
  const exposure = state.assumptions.exposureMultipliers[state.solar.exposure] ?? 1;
  const manualBase = state.assumptions.baseSunHours ?? 4.8;
  const precision = state.solarPrecision;
  let baseHours = manualBase;
  let usingPvWatts = false;
  let source = `Manual assumption (${manualBase.toFixed(1)} sun-hr/day baseline).`;

  if (precision.enabled && precision.hasPinned && precision.status === 'ready' && Array.isArray(precision.monthlySunHours)) {
    const month = clamp(Number(precision.month), 1, 12);
    const monthlyValue = precision.monthlySunHours[month - 1];
    if (Number.isFinite(monthlyValue) && monthlyValue >= 0) {
      baseHours = monthlyValue;
      usingPvWatts = true;
      if (exposure < 1) {
        source = `PVWatts ${monthLabel(month)} sun-hours (${baseHours.toFixed(1)} hr) with ${Math.round(exposure * 100)}% shading override applied.`;
      } else {
        source = `PVWatts monthly sun-hours for ${monthLabel(month)} at your pinned location.`;
      }
    }
  }

  return {
    adjustedHours: baseHours * exposure,
    baseHours,
    exposure,
    usingPvWatts,
    source
  };
}

function getPvWattsApiKey() {
  const key = String(state.assumptions.pvWattsApiKey || "").trim();
  return key.length > 0 ? key : "DEMO_KEY";
}

async function fetchPvWattsMonthlySunHours(lat, lon) {
  const params = new URLSearchParams({
    api_key: getPvWattsApiKey(),
    lat: lat.toFixed(6),
    lon: lon.toFixed(6),
    system_capacity: "1",
    module_type: "0",
    losses: "0",
    array_type: "1",
    tilt: "0",
    azimuth: lat >= 0 ? "180" : "0",
    timeframe: "monthly",
    radius: "100"
  });

  const response = await fetchWithTimeout(`https://developer.nlr.gov/api/pvwatts/v8.json?${params.toString()}`);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const payload = await response.json();
  const errors = Array.isArray(payload?.errors) ? payload.errors.filter(Boolean) : [];
  if (errors.length > 0) {
    throw new Error(errors.join(" "));
  }

  const values = payload?.outputs?.solrad_monthly;
  if (!Array.isArray(values) || values.length !== 12) {
    throw new Error("No monthly solar data returned.");
  }

  if (values.some(value => !Number.isFinite(value) || value < 0)) {
    throw new Error("PVWatts data was invalid.");
  }

  return values;
}

function refreshSolarPrecisionUi() {
  const controls = byId("solarPrecisionControls");
  const yes = byId("solarPrecisionYes");
  const no = byId("solarPrecisionNo");
  const monthSelect = byId("solarMonthSelect");
  const pinButton = byId("solarPinLocation");
  const pinSummary = byId("solarPinSummary");
  const status = byId("solarPrecisionStatus");
  if (!controls || !yes || !no || !monthSelect || !pinButton || !pinSummary || !status) {
    return;
  }

  const precision = state.solarPrecision;
  const enabled = state.solar.enabled || resolveComponentValue('solarWatts', 0).value > 0;

  yes.classList.toggle("active", precision.enabled);
  no.classList.toggle("active", !precision.enabled);
  yes.setAttribute("aria-pressed", String(precision.enabled));
  no.setAttribute("aria-pressed", String(!precision.enabled));
  yes.disabled = !enabled;
  no.disabled = !enabled;

  controls.classList.toggle("hidden", !precision.enabled);
  controls.classList.toggle("disabled", !enabled);

  monthSelect.value = String(precision.month);
  monthSelect.disabled = !enabled || !precision.enabled;
  pinButton.disabled = !enabled || !precision.enabled;

  pinSummary.textContent = mapSelectionSummary("solar");

  if (!precision.enabled) {
    status.textContent = "Precision mode off. Using manual base sun-hours.";
    return;
  }

  if (!precision.hasPinned) {
    status.textContent = "Pin a map location to pull monthly sun-hours from PVWatts.";
    return;
  }

  if (precision.status === "loading") {
    status.textContent = "Loading PVWatts monthly sun-hours...";
    return;
  }

  if (precision.status === "error") {
    status.textContent = `PVWatts unavailable (${precision.error}). Using manual baseline.`;
    return;
  }

  status.textContent = precision.status === "ready"
    ? `PVWatts ready for ${monthLabel(precision.month)} at this location.`
    : "Using manual peak sun-hours while waiting for PVWatts.";
}

async function ensureSolarPrecisionData() {
  const precision = state.solarPrecision;
  if (!precision.enabled || !precision.hasPinned) {
    refreshSolarPrecisionUi();
    return;
  }

  const locationKey = `${precision.lat.toFixed(4)},${precision.lon.toFixed(4)}`;
  if (Array.isArray(precision.monthlySunHours) && precision.lastFetchedKey === locationKey) {
    precision.status = "ready";
    precision.error = "";
    refreshSolarPrecisionUi();
    calculate();
    return;
  }

  const requestId = ++solarRequestNonce;
  precision.status = "loading";
  precision.error = "";
  refreshSolarPrecisionUi();

  try {
    const monthlySunHours = await fetchPvWattsMonthlySunHours(precision.lat, precision.lon);
    if (requestId !== solarRequestNonce) {
      return;
    }
    precision.monthlySunHours = monthlySunHours;
    precision.lastFetchedKey = locationKey;
    precision.status = "ready";
    precision.error = "";
  } catch (error) {
    if (requestId !== solarRequestNonce) {
      return;
    }
    precision.status = "error";
    precision.error = error instanceof Error ? error.message : "Request failed.";
    precision.monthlySunHours = null;
    precision.lastFetchedKey = "";
  }

  refreshSolarPrecisionUi();
  calculate();
}

function computeFridgeThermalModel() {
  const pinned = state.fridgePrecision.enabled && state.fridgePrecision.hasPinned;
  const outdoor = pinned ? fridgeClimateDayTempF ?? estimateDaytimeTemperatureFromPrecision() : state.fridgeAverageTempF;
  const offset = pinned ? state.trip.interiorOffsetF : 0;
  const dayTempF = clamp(outdoor + offset, MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F);
  const nightTempF = clamp(((pinned ? fridgeClimateNightTempF : state.fridgeNightTempF) ?? inferNightTemperature(outdoor)) + offset, MIN_FRIDGE_TEMP_F, MAX_FRIDGE_TEMP_F);
  const dayDuty = fridgeDutyAtTemp(dayTempF);
  const nightDuty = fridgeDutyAtTemp(nightTempF);
  const dayWeight = state.assumptions.fridgeDayWeight;
  const nightWeight = 1 - dayWeight;
  const dailyDuty = dayDuty * dayWeight + nightDuty * nightWeight;
  const fridgeDevice = DEVICE_LIBRARY.find((device) => device.id === "fridge");
  const watts = fridgeDevice ? getDeviceWatts(fridgeDevice, state.loads.fridge) : 45;
  const dailyWh = watts * 24 * dailyDuty;

  return {
    dayTempF,
    nightTempF,
    dayDuty,
    nightDuty,
    dailyDuty,
    watts,
    dailyWh
  };
}

function initStateFromLibrary() {
  DEVICE_LIBRARY.forEach((device) => {
    state.loads[device.id] = {
      enabled: device.defaultOn,
      hours: device.fixedDailyHours || device.defaultHours,
      lightType: device.supportsLightType ? "led" : null,
      customWatts: null, customDutyFactor: null, quantity: 1, measuredWh: null, surgeWatts: null,
      ...LOAD_DEFAULTS[device.id]
    };
  });
}

// Keep the precise number on import or when typed. Only snap deliberate slider movements.
function paintRange(input, label) {
  const fraction = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));
  input.style.setProperty('--progress', `${fraction * 100}%`);
  input.setAttribute('aria-valuetext', label);
}

function onSlide(input, step, change) {
  input.step = 'any';
  const move = value => {
    const snapped = Number((Math.round(value / step) * step).toFixed(6));
    const min = Number(input.min), max = Number(input.max);
    const next = value <= min ? min : value >= max ? max : clamp(snapped, min, max);
    input.value = String(next);
    change(next);
  };
  input.addEventListener('input', () => move(Number(input.value)));
  input.addEventListener('keydown', event => {
    const direction = {ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1}[event.key];
    if (!direction) return;
    event.preventDefault();
    const value = Number(input.value);
    const tick = direction > 0 ? Math.floor(value / step + 1e-8) + 1 : Math.ceil(value / step - 1e-8) - 1;
    move(tick * step);
  });
  return nextStep => { step = nextStep; };
}

function createLoadCard(device) {
  const card = document.createElement("article");
  card.className = "load-card";
  card.dataset.device = device.id;
  const config = state.loads[device.id];

  const name = escapeHtml(device.name);
  card.innerHTML = `
    <div class="load-title">
      <button class="device-toggle" type="button" role="switch" aria-label="${name}">
        <span class="switch-track" aria-hidden="true"></span><span>${name}</span>
      </button>
      <label class="unit-field watts">
        <input data-watt-edit type="number" min="0" max="20000" step="any" required value="${device.watts}" aria-label="${name} operating watts" /> W
      </label>
      <span class="device-total"></span>
    </div>
    <div class="load-runtime">
      ${device.id === 'fridge' ? `
        <label for="fridgeTempInput">Van temp.</label>
        <input id="fridgeTempInput" data-fridge-temp type="range" step="any" aria-label="Daytime temperature inside the van" />
        <label class="unit-field"><input type="number" required step="any" data-fridge-day aria-label="Daytime temperature inside the van in °F" /><span data-fridge-day-unit>°F</span></label>
      ` : `
        <span>Hours/day</span>
        <input data-load-hours type="range" min="0" max="${device.maxHours}" step="any" value="${config.hours}" aria-label="${name} hours per day" />
        <label class="unit-field"><input required data-detail="hours" type="number" min="0" max="24" step="any" aria-label="${name} exact hours per day" /> h</label>
      `}
    </div>
    <div class="load-options">
      ${device.supportsLightType ? `
        <div class="lighting-variant">
          <span>Lighting type</span>
          <div class="segmented" role="group" aria-label="Lighting type">
            <button type="button" class="seg-btn" data-light-type="led">LED</button>
            <button type="button" class="seg-btn" data-light-type="halogen">Halogen</button>
          </div>
        </div>` : ''}
      ${device.id === 'fridge' ? `
        <div class="fridge-temp-control" data-fridge-temp-wrap>
          <div class="fridge-temp-head">
            <span>Temperature unit</span>
            <div class="segmented temp-unit-toggle" role="group" aria-label="Temperature unit">
              <button type="button" class="seg-btn" data-temp-unit="f">&deg;F</button>
              <button type="button" class="seg-btn" data-temp-unit="c">&deg;C</button>
            </div>
          </div>
          <div class="planning-fields">
            <label><span>Nighttime (<span data-fridge-night-unit>°F</span>)</span><input type="number" step="any" data-fridge-night placeholder="Estimate" /></label>
          </div>
          <p class="fridge-insight">
            Estimated compressor use · <strong data-fridge-duty>${(computeFridgeThermalModel().dailyDuty * 100).toFixed(0)}%</strong>
          </p>
          <p class="fridge-readout"><strong data-fridge-draw></strong> per fridge</p>
          <p class="fridge-insight" data-fridge-source></p>
          <div class="fridge-precision">
            <div class="fridge-precision-header">
              <span>Historical outdoor temperatures</span>
              <div class="segmented" data-fridge-precision-toggle role="group" aria-label="Use historical climate for fridge cycling">
                <button type="button" class="seg-btn" data-fridge-precision="yes">Yes</button>
                <button type="button" class="seg-btn" data-fridge-precision="no">No</button>
              </div>
            </div>
            <div class="fridge-precision-body hidden" data-fridge-precision-body>
              <label class="select-field" for="fridgeMonthSelect">
                <span>Month</span>
                <select id="fridgeMonthSelect" data-fridge-month>
                  ${MONTH_OPTIONS.map((option) => `<option value="${option.value}">${option.label}</option>`).join("")}
                </select>
              </label>
              <button type="button" class="ghost-btn compact-btn" data-change-location>Change location</button>
              <label>Inside van relative to outdoors (°F)<input id="interiorOffsetF" type="number" step="any" min="-60" max="80" required value="0" /></label>
              <p class="fridge-insight" data-fridge-pin-summary>${mapSelectionSummary()}</p>
            </div>
          </div>
        </div>
      ` : ''}
    </div>
    <p class="load-note override-note" hidden></p>
  `;

  const toggle = card.querySelector('.device-toggle');
  const slider = card.querySelector('[data-load-hours]');
  const exactHours = card.querySelector('[data-detail="hours"]');
  const wattEdit = card.querySelector('[data-watt-edit]');
  const lightButtons = [...card.querySelectorAll('[data-light-type]')];
  const fridgeTempWrap = card.querySelector('[data-fridge-temp-wrap]');
  const fridgeTempSlider = card.querySelector('[data-fridge-temp]');
  const fridgeDayInput = card.querySelector('[data-fridge-day]');
  const fridgeNightInput = card.querySelector('[data-fridge-night]');
  const fridgeTempUnitButtons = [...card.querySelectorAll('[data-temp-unit]')];
  const fridgeDuty = card.querySelector('[data-fridge-duty]');
  const fridgeDraw = card.querySelector('[data-fridge-draw]');
  const fridgeSource = card.querySelector('[data-fridge-source]');
  const fridgePrecisionBody = card.querySelector('[data-fridge-precision-body]');
  const fridgePrecisionButtons = [...card.querySelectorAll('[data-fridge-precision]')];
  const fridgeMonthSelect = card.querySelector('[data-fridge-month]');
  const fridgePinSummary = card.querySelector('[data-fridge-pin-summary]');

  toggle.addEventListener('click', () => {
    config.enabled = !config.enabled;
    updateLoadCard(device.id);
    calculate();
  });

  let previousWatts;
  wattEdit.addEventListener('focus', () => { previousWatts = config.customWatts; wattEdit.select(); });
  wattEdit.addEventListener('input', () => {
    if (!wattEdit.checkValidity()) return;
    const base = device.supportsLightType
      ? (config.lightType === 'halogen' ? state.assumptions.halogenWatts : state.assumptions.ledWatts)
      : device.watts;
    config.customWatts = Number(wattEdit.value) === base ? null : Number(wattEdit.value);
    updateLoadCard(device.id);
    calculate();
  });
  wattEdit.addEventListener('blur', () => {
    if (wattEdit.value === '' && !wattEdit.validity.badInput) {
      config.customWatts = null;
      updateLoadCard(device.id);
      calculate();
    }
  });
  wattEdit.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      config.customWatts = previousWatts;
      wattEdit.value = String(getDeviceWatts(device, config));
      updateLoadCard(device.id);
      calculate();
    }
    if (event.key === 'Enter') wattEdit.blur();
  });

  if (slider) {
    const setHours = hours => {
      config.hours = hours;
      updateLoadCard(device.id);
      calculate();
    };
    onSlide(slider, device.step, setHours);
    exactHours.addEventListener('input', () => {
      if (exactHours.checkValidity()) setHours(Number(exactHours.value));
    });
  }

  if (lightButtons.length > 0) {
    lightButtons.forEach((button) => {
      button.addEventListener("click", () => {
        config.lightType = button.dataset.lightType;
        config.customWatts = null;
        updateLoadCard(device.id);
        calculate();
      });
    });
  }

  if (fridgeTempSlider) {
    onSlide(fridgeTempSlider, 1, () => {
      state.fridgeAverageTempF = parseFridgeTempSliderValue(fridgeTempSlider.value);
      updateLoadCard("fridge");
      calculate();
    });
    fridgeDayInput.addEventListener("input", () => {
      if (!fridgeDayInput.checkValidity()) return;
      state.fridgeAverageTempF = parseFridgeTempSliderValue(fridgeDayInput.value);
      updateLoadCard("fridge");
      calculate();
    });
    fridgeNightInput.addEventListener("input", () => {
      if (!fridgeNightInput.checkValidity()) return;
      state.fridgeNightTempF = fridgeNightInput.value === '' ? null : parseFridgeTempSliderValue(fridgeNightInput.value);
      updateLoadCard("fridge");
      calculate();
    });
  }

  if (fridgeTempUnitButtons.length > 0) {
    fridgeTempUnitButtons.forEach((button) => {
      button.addEventListener("click", () => {
        state.fridgeTempUnit = button.dataset.tempUnit === "c" ? "c" : "f";
        updateLoadCard("fridge");
      });
    });
  }

  if (fridgePrecisionButtons.length > 0) {
    fridgePrecisionButtons.forEach((button) => {
      button.addEventListener("click", () => {
        unlinkClimate();
        state.fridgePrecision.enabled = button.dataset.fridgePrecision === "yes";
        if (state.fridgePrecision.enabled) {
          fridgeElevationStatus = "idle";
          resetFridgeClimateState();
          if (state.fridgePrecision.hasPinned) {
            scheduleFridgeClimateResolve(120);
          } else {
            openMapModal("fridge", button);
          }
        } else {
          fridgeElevationStatus = "idle";
          resetFridgeClimateState();
          closeMapModal();
        }
        updateLoadCard("fridge");
        calculate();
      });
    });
  }

  if (fridgeMonthSelect) {
    fridgeMonthSelect.addEventListener("change", () => {
      unlinkClimate();
      state.fridgePrecision.month = Number(fridgeMonthSelect.value);
      if (state.fridgePrecision.enabled && state.fridgePrecision.hasPinned) {
        scheduleFridgeClimateResolve(120);
      } else {
        resetFridgeClimateState();
      }
      updateLoadCard("fridge");
      calculate();
    });
  }

  loadUiMap.set(device.id, {
    card,
    toggle,
    slider,
    total: card.querySelector('.device-total'),
    override: card.querySelector('.override-note'),
    wattEdit,
    lightButtons,
    fridgeTempWrap,
    fridgeTempSlider,
    fridgeDayInput,
    fridgeNightInput,
    fridgeTempUnitButtons,
    fridgeDuty,
    fridgeDraw,
    fridgeSource,
    fridgePrecisionBody,
    fridgePrecisionButtons,
    fridgeMonthSelect,
    fridgePinSummary
  });

  addLoadDetails(card, device);
  updateLoadCard(device.id);
  return card;
}

function updateLoadCard(deviceId) {
  const ui = loadUiMap.get(deviceId);
  const device = DEVICE_LIBRARY.find((entry) => entry.id === deviceId);
  if (!ui || !device) {
    return;
  }

  const config = state.loads[deviceId];
  const watts = getDeviceWatts(device, config);
  const fridgeModel = deviceId === "fridge" ? computeFridgeThermalModel() : null;

  ui.card.classList.toggle("disabled", !config.enabled);
  ui.toggle.setAttribute('aria-checked', String(config.enabled));
  if (ui.slider) {
    // Short-use devices need a finer scale. A typed or imported value can always extend it.
    if (config.hours > Number(ui.slider.max)) ui.slider.max = '24';
    ui.slider.value = String(config.hours);
    paintRange(ui.slider, `${formatValue(config.hours)} hours per day`);
  }
  if (document.activeElement !== ui.wattEdit) ui.wattEdit.value = String(watts);
  ui.wattEdit.title = 'Watts while running. Clear to restore the default.';
  ui.override.textContent = config.measuredWh != null
    ? `Using your measurement of ${formatEnergy(config.measuredWh)}/day per device. Clear it in Details to estimate from watts again.`
    : config.quantity > 1 ? `${config.quantity} devices · watts shown per device` : '';
  ui.override.hidden = !ui.override.textContent;

  if (ui.lightButtons.length > 0) {
    ui.lightButtons.forEach((button) => {
      button.classList.toggle("active", button.dataset.lightType === config.lightType);
      button.setAttribute("aria-pressed", String(button.dataset.lightType === config.lightType));
    });
  }

  if (ui.fridgeTempSlider) {
    const precisionLocked = config.enabled && state.fridgePrecision.enabled && state.fridgePrecision.hasPinned;
    const sliderBounds = getFridgeTempSliderBounds();
    ui.fridgeTempSlider.disabled = !config.enabled || precisionLocked;
    if (precisionLocked && config.measuredWh == null) {
      ui.override.hidden = false;
      ui.override.textContent = 'Using the temperature at your pin. Open Details to change location or enter it yourself.';
    }
    // Let the slider cover common cabin temperatures and retain the full typed range.
    if (document.activeElement !== ui.fridgeTempSlider) {
      ui.fridgeTempSlider.min = String(getFridgeTempSliderValue(Math.min(fridgeModel.dayTempF, 32)));
      ui.fridgeTempSlider.max = String(getFridgeTempSliderValue(Math.max(fridgeModel.dayTempF, 113)));
    }
    ui.fridgeTempSlider.value = String(getFridgeTempSliderValue(fridgeModel.dayTempF));
    paintRange(ui.fridgeTempSlider, formatFridgeTemperature(fridgeModel.dayTempF));
    ui.fridgeDayInput.setAttribute('aria-label', `Daytime temperature inside the van in °${state.fridgeTempUnit.toUpperCase()}`);
    for (const [key, input, value] of [
      ['day', ui.fridgeDayInput, fridgeModel.dayTempF],
      ['night', ui.fridgeNightInput, precisionLocked ? fridgeModel.nightTempF : state.fridgeNightTempF]
    ]) {
      ui.card.querySelector(`[data-fridge-${key}-unit]`).textContent = `°${state.fridgeTempUnit.toUpperCase()}`;
      input.min = String(sliderBounds.min);
      input.max = String(sliderBounds.max);
      input.disabled = ui.fridgeTempSlider.disabled;
      if (input !== document.activeElement) input.value = value == null ? ''
        : String(clamp(Number(getFridgeTempSliderValue(value).toFixed(2)), sliderBounds.min, sliderBounds.max));
    }
    if (ui.fridgeTempUnitButtons?.length > 0) {
      ui.fridgeTempUnitButtons.forEach((button) => {
        button.classList.toggle("active", button.dataset.tempUnit === state.fridgeTempUnit);
        button.setAttribute("aria-pressed", String(button.dataset.tempUnit === state.fridgeTempUnit));
        button.disabled = !config.enabled;
      });
    }
    if (ui.fridgeDuty && fridgeModel) {
      ui.fridgeDuty.textContent = config.measuredWh == null ? `${formatValue(fridgeModel.dailyDuty * 100, 1)}% of the day` : 'Measured use';
    }
    if (ui.fridgeDraw && fridgeModel) {
      ui.fridgeDraw.textContent = `${formatEnergy(config.measuredWh ?? fridgeModel.dailyWh)}/day`;
    }
    if (ui.fridgeSource) {
      if (!config.enabled) {
        ui.fridgeSource.textContent = "Turn fridge on to estimate compressor behavior.";
      } else if (state.fridgePrecision.enabled && state.fridgePrecision.hasPinned) {
        if (fridgeClimateStatus === "loading") {
          ui.fridgeSource.textContent = "Loading location climate averages. Using a rough location estimate in the meantime.";
        } else if (fridgeClimateStatus === "ready") {
          const years = fridgeClimateYearsRange ? ` (${fridgeClimateYearsRange})` : "";
          ui.fridgeSource.textContent = `${monthLabel(state.fridgePrecision.month)} climate${years}. Inside estimate after adjustment · ${formatFridgeTemperature(fridgeModel.dayTempF)} day / ${formatFridgeTemperature(fridgeModel.nightTempF)} night.`;
        } else if (fridgeClimateStatus === "error") {
          ui.fridgeSource.textContent = `Precision climate unavailable (${fridgeClimateError}). Using location/elevation estimate.`;
        } else {
          ui.fridgeSource.textContent = `Precision mode: ${monthLabel(state.fridgePrecision.month)} + pinned map spot + elevation.`;
        }
      } else if (state.fridgePrecision.enabled) {
        ui.fridgeSource.textContent = "Precision mode on. Pin your map location to use monthly climate averages.";
      } else {
        ui.fridgeSource.textContent = state.fridgeNightTempF == null
          ? `Estimated nighttime ambient ${formatFridgeTemperature(fridgeModel.nightTempF)}.`
          : "Using your daytime and nighttime ambient temperatures.";
      }
    }
    ui.fridgeTempWrap.classList.toggle("disabled", !config.enabled);

    if (ui.fridgePrecisionBody) {
      ui.fridgePrecisionBody.classList.toggle("hidden", !state.fridgePrecision.enabled);
      ui.fridgePrecisionBody.classList.toggle("disabled", !config.enabled);
    }

    if (ui.fridgePrecisionButtons?.length > 0) {
      ui.fridgePrecisionButtons.forEach((button) => {
        const isYes = button.dataset.fridgePrecision === "yes";
        button.disabled = !config.enabled;
        button.setAttribute("aria-pressed", String(state.fridgePrecision.enabled === isYes));
        button.classList.toggle(
          "active",
          (state.fridgePrecision.enabled && isYes) || (!state.fridgePrecision.enabled && !isYes)
        );
      });
    }

    if (ui.fridgeMonthSelect) {
      ui.fridgeMonthSelect.value = String(state.fridgePrecision.month);
      ui.fridgeMonthSelect.disabled = !config.enabled || !state.fridgePrecision.enabled;
    }

    if (ui.fridgePinSummary) {
      ui.fridgePinSummary.textContent = mapSelectionSummary();
    }

    updateMapSelectionLabel();
  }

  refreshLoadDetails(device);
  // Disabled appliances keep their settings, but hidden fields must not block valid results.
  ui.card.querySelectorAll('input, select').forEach(field => {
    if (field.id === 'interiorOffsetF') {
      field.disabled = !config.enabled || !state.fridgePrecision.enabled;
      if (field.disabled) field.value = String(state.trip.interiorOffsetF);
    } else if (!config.enabled) field.disabled = true;
    else if (!field.matches('[data-fridge-temp], [data-fridge-day], [data-fridge-night], [data-fridge-month]')) field.disabled = false;
  });
}

function buildLoadCards() {
  const grid = byId('loadsGrid');
  for (const group of LOAD_GROUPS) {
    const section = document.createElement('details');
    section.className = 'load-group';
    section.id = `group-${group.id}`;
    section.open = true;
    section.hidden = group.id === 'custom';
    section.innerHTML = `<summary>
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${group.icon}"/></svg>
      ${group.name} <span id="total-${group.id}"></span>
    </summary>`;
    grid.append(section);
    for (const id of group.devices) section.append(createLoadCard(DEVICE_LIBRARY.find(d => d.id === id)));
  }
}

function dailyEnergy(wh) {
  if (wh > 0 && wh < 1) return '<1 Wh/day';
  return `${Math.round(wh).toLocaleString('en-US')} Wh/day`;
}

function renderLoadTotals(profile) {
  const totals = new Map(profile.entries.map(entry => [entry.id, entry.wh]));
  const customs = DEVICE_LIBRARY.filter(device => !BUILTIN_IDS.has(device.id));
  byId('group-custom').hidden = !customs.length;
  for (const group of LOAD_GROUPS) {
    const ids = group.id === 'custom' ? customs.map(d => d.id) : group.devices;
    const wh = ids.reduce((sum, id) => sum + (totals.get(id) ?? 0), 0);
    byId(`total-${group.id}`).textContent = dailyEnergy(wh);
    for (const id of ids) {
      const ui = loadUiMap.get(id);
      if (ui) ui.total.textContent = totals.has(id) ? dailyEnergy(totals.get(id)) : 'Off';
    }
  }
  const overhead = totals.get('conversion-overhead') ?? 0;
  byId('loadTotal').textContent = dailyEnergy(profile.dailyWh);
  byId('loadMath').textContent = `Your appliances use ${dailyEnergy(profile.dailyWh - overhead)}.` +
    (overhead > 0 ? ` Converting power and keeping the inverter on adds ${dailyEnergy(overhead)}.` : '');
}

function wireBooleanToggle(containerId, initialValue, onChange) {
  const container = byId(containerId);
  const yesButton = container.querySelector('[data-choice="yes"]');
  const noButton = container.querySelector('[data-choice="no"]');

  const setValue = (value, silent = false) => {
    yesButton.classList.toggle("active", value);
    noButton.classList.toggle("active", !value);
    yesButton.setAttribute("aria-pressed", String(value));
    noButton.setAttribute("aria-pressed", String(!value));

    if (!silent) {
      onChange(value);
      calculate();
    }
  };

  yesButton.addEventListener("click", () => setValue(true));
  noButton.addEventListener("click", () => setValue(false));
  setValue(initialValue, true);

  return (value) => setValue(Boolean(value), true);
}

function wireChoiceToggle(containerId, attrName, initialValue, onChange) {
  const container = byId(containerId);
  const buttons = [...container.querySelectorAll(`button[${attrName}]`)];

  const setValue = (value, silent = false) => {
    buttons.forEach((button) => {
      button.classList.toggle("active", button.getAttribute(attrName) === value);
      button.setAttribute("aria-pressed", String(button.getAttribute(attrName) === value));
    });

    if (!silent) {
      onChange(value);
      calculate();
    }
  };

  buttons.forEach((button) => {
    button.addEventListener("click", () => setValue(button.getAttribute(attrName)));
  });

  setValue(initialValue, true);
  return (value) => setValue(String(value), true);
}

function wireRange(inputId, outputId, formatter, onChange) {
  const input = byId(inputId);
  const output = byId(outputId);

  const number = document.createElement('input');
  number.type = 'number'; number.required = true; number.className = 'exact-input'; number.min = input.min;
  let sliderMax = Number(input.max);
  const exactMax = { installedAh: MAX_BANK_AH, solarWatts: 20000, driveHoursDay: 24, autonomyDays: 30 };
  number.max = String(exactMax[inputId] ?? sliderMax);
  number.step = 'any'; number.id = `${inputId}Exact`;
  const step = inputId === 'installedAh' ? 10 : Number(input.step);
  input.step = 'any';
  const label = document.querySelector(`label[for="${inputId}"]`);
  number.setAttribute('aria-label', `${label?.querySelector('span')?.textContent ?? inputId} exact value`);
  const controls = document.createElement('div');
  controls.className = 'range-control';
  input.before(controls);
  controls.append(input, number);
  const setValue = (value, range) => {
    if (range) {
      sliderMax = range.max;
      number.max = String(range.exactMax);
      setStep(range.step);
    }
    input.max = String(Math.max(sliderMax, value));
    input.value = String(value);
    if (document.activeElement !== number) number.value = String(value);
    output.textContent = formatter(value);
    paintRange(input, output.textContent);
  };
  number.addEventListener('input', () => {
    if (!number.checkValidity()) return;
    const value = Number(number.value);
    setValue(value);
    onChange(value);
    calculate();
  });
  const setStep = onSlide(input, step, value => {
    number.value = String(value);
    output.textContent = formatter(value);
    paintRange(input, output.textContent);
    onChange(value);
    calculate();
  });

  setValue(parseFloat(input.value));
  return setValue;
}

// Only the selected rating stays fixed when the charging voltage changes.
function chargerUnit() {
  return state.alternator.outputAmps == null ? 'W' : 'A';
}

function setChargerRating(unit, value) {
  delete state.alternator.example;
  const amps = unit === 'A';
  delete state.alternator[amps ? 'powerWatts' : 'outputAmps'];
  state.alternator[amps ? 'outputAmps' : 'powerWatts'] = value;
}

function syncChargerControls() {
  const unit = chargerUnit();
  const amps = unit === 'A';
  const label = `DC-DC charger output in ${amps ? 'amps' : 'watts'}`;
  const value = amps ? state.alternator.outputAmps : state.alternator.powerWatts;
  setChargerUnitUi(unit);
  const range = amps ? { max: 100, step: 5, exactMax: MAX_CHARGER_WATTS / state.trip.chargeVoltage }
    : { max: 3000, step: 50, exactMax: MAX_CHARGER_WATTS };
  const rounded = Number(formatValue(value));
  uiSetters.altPower(rounded && rounded <= range.exactMax ? rounded : value, range);
  byId('altPower').setAttribute('aria-label', label);
  byId('altPowerExact').setAttribute('aria-label', label + ', exact value');
  byId('altPowerUnit').textContent = unit;
  byId('chargerMaxWatts').value = state.alternator.maxOutputWatts ?? '';
}

function changeChargerUnit(unit) {
  if (unit === chargerUnit()) return;
  const { amps, watts, outputWatts } = chargerOutput(state.alternator, state.trip.chargeVoltage);
  // Convert the label rating, not the output after vehicle or charger limits.
  setChargerRating(unit, unit === 'A' ? amps : state.alternator.example ? outputWatts : watts);
  syncChargerControls();
}

function addRangeUnit(id, unit) {
  const exact = byId(id + 'Exact');
  const field = document.createElement('label');
  field.className = 'unit-field';
  const suffix = document.createElement('span');
  suffix.id = id + 'Unit';
  suffix.textContent = unit;
  suffix.setAttribute('aria-hidden', 'true');
  exact.before(field);
  field.append(exact, suffix);
}

function wireChargerControls() {
  uiSetters.altPower = wireRange('altPower', 'altPowerValue',
    value => `${formatValue(value)} ${chargerUnit()}`, value => setChargerRating(chargerUnit(), value));
  addRangeUnit('altPower', chargerUnit());
  byId('altPowerExact').setAttribute('aria-describedby', 'chargerConversion');
  setChargerUnitUi = wireChoiceToggle('chargerUnit', 'data-unit', chargerUnit(), changeChargerUnit);
  byId('chargerMaxWatts').addEventListener('input', ({ target }) => {
    if (!target.checkValidity()) return;
    delete state.alternator.example;
    if (target.value === '') delete state.alternator.maxOutputWatts;
    else state.alternator.maxOutputWatts = Number(target.value);
    calculate();
  });
}

function wireSolarPrecisionControls() {
  const yes = byId("solarPrecisionYes");
  const no = byId("solarPrecisionNo");
  const monthSelect = byId("solarMonthSelect");
  const pinButton = byId("solarPinLocation");

  if (!yes || !no || !monthSelect || !pinButton) {
    return;
  }

  yes.addEventListener("click", () => {
    state.solarPrecision.enabled = true;
    if (state.fridgePrecision.enabled) {
      state.solarPrecision.month = state.fridgePrecision.month;
      monthSelect.value = String(state.solarPrecision.month);
    }
    if (!state.solarPrecision.hasPinned && state.fridgePrecision.hasPinned) {
      state.solarPrecision.lat = state.fridgePrecision.lat;
      state.solarPrecision.lon = state.fridgePrecision.lon;
      state.solarPrecision.hasPinned = true;
      state.solarPrecision.monthlySunHours = null;
      state.solarPrecision.lastFetchedKey = "";
      state.solarPrecision.status = "idle";
    }
    refreshSolarPrecisionUi();
    ensureSolarPrecisionData();
    calculate();
  });

  no.addEventListener("click", () => {
    state.solarPrecision.enabled = false;
    unlinkClimate();
    solarRequestNonce += 1;
    state.solarPrecision.status = "idle";
    state.solarPrecision.error = "";
    refreshSolarPrecisionUi();
    calculate();
  });

  monthSelect.addEventListener("change", () => {
    state.solarPrecision.month = clamp(Number(monthSelect.value), 1, 12);
    syncClimate();
    refreshSolarPrecisionUi();
    calculate();
  });

  pinButton.addEventListener("click", () => {
    openMapModal("solar", pinButton);
  });

  refreshSolarPrecisionUi();
}

function updateMapSelectionLabel() {
  const label = byId("mapSelectionLabel");
  if (label) {
    label.textContent = mapSelectionSummary(activeMapContext);
  }

  const title = byId("mapDialogTitle");
  const copy = byId("mapDialogCopy");
  if (!title || !copy) {
    return;
  }

  if (activeMapContext === "solar") {
    title.textContent = "Pin your solar location";
    copy.textContent =
      "Choose a location for monthly peak sun-hours from PVWatts.";
  } else {
    title.textContent = "Pin your camp location";
    copy.textContent =
      "Choose a location for historical outdoor temperatures. The month comes from the fridge settings.";
  }
}

// The optional map must never hold up the planner on a slow connection.
let mapLibrary;
function loadMapLibrary() {
  if (!mapLibrary) {
    const base = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.';
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = base + 'css';
    const script = document.createElement('script');
    script.src = base + 'js';
    mapLibrary = Promise.all([css, script].map(asset => new Promise((resolve, reject) => {
      asset.onload = resolve;
      asset.onerror = reject;
      document.head.append(asset);
    }))).catch(error => {
      css.remove();
      script.remove();
      mapLibrary = null;
      throw error;
    });
  }
  return mapLibrary;
}

function initPrecisionMap() {
  if (precisionMap) return;

  const mapState = activeMapContext === "solar" ? state.solarPrecision : state.fridgePrecision;

  precisionMap = window.L.map("precisionMap", { zoomControl: true }).setView(
    [mapState.lat, mapState.lon],
    6
  );

  window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 16,
    attribution: "&copy; OpenStreetMap contributors"
  }).on('tileerror', () => {
    byId('mapStatus').textContent = 'Some of the map couldn’t load. Check your connection before placing a pin.';
  }).on('tileload', () => { byId('mapStatus').textContent = ''; }).addTo(precisionMap);

  if (mapState.hasPinned) {
    precisionMarker = window.L.marker([mapState.lat, mapState.lon]).addTo(precisionMap);
  }

  precisionMap.on("click", (event) => {
    const activeState = activeMapContext === "solar" ? state.solarPrecision : state.fridgePrecision;
    activeState.lat = clamp(event.latlng.lat, -85, 85);
    activeState.lon = ((event.latlng.lng + 180) % 360 + 360) % 360 - 180;
    activeState.hasPinned = true;
    if (precisionMarker) {
      precisionMarker.setLatLng(event.latlng);
    } else {
      precisionMarker = window.L.marker(event.latlng).addTo(precisionMap);
    }
    if (activeMapContext === "solar") {
      state.solarPrecision.monthlySunHours = null;
      state.solarPrecision.lastFetchedKey = "";
      state.solarPrecision.status = "idle";
      state.solarPrecision.error = "";
      refreshSolarPrecisionUi();
      syncClimate();
      ensureSolarPrecisionData();
      calculate();
    } else {
      unlinkClimate();
      activeState.elevationFt = null;
      fridgeElevationStatus = "loading";
      resetFridgeClimateState();
      scheduleFridgeClimateResolve(320);
      updateLoadCard("fridge");
      calculate();
      resolveFridgeElevationFromPin(activeState.lat, activeState.lon);
    }
    updateMapSelectionLabel();
  });
}

async function openMapModal(context, trigger) {
  const modal = byId("mapModal");
  activeMapContext = context;
  mapReturnFocus = trigger;
  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
  modal.querySelector('.map-dialog').scrollTop = 0;
  updateMapSelectionLabel();
  byId('closeMapModal').focus();
  if (!precisionMap) byId('mapStatus').textContent = 'Loading map…';
  try {
    await loadMapLibrary();
    if (modal.classList.contains('hidden') || mapReturnFocus !== trigger) return;
    byId('precisionMap').hidden = false;
    initPrecisionMap();
  } catch {
    byId('precisionMap').hidden = true;
    byId('mapStatus').textContent = 'Map unavailable. Reopen it to try again or close it and use your own estimates.';
    return;
  }
  byId('mapStatus').textContent = '';
  byId('pinCenter').hidden = false;
  const active = context === 'solar' ? state.solarPrecision : state.fridgePrecision;
  const center = [active.lat, active.lon];
  precisionMap.invalidateSize();
  precisionMap.setView(center);
  if (active.hasPinned) {
    if (precisionMarker) precisionMarker.setLatLng(center);
    else precisionMarker = window.L.marker(center).addTo(precisionMap);
  } else if (precisionMarker) {
    precisionMap.removeLayer(precisionMarker);
    precisionMarker = null;
  }
}

function closeMapModal() {
  const modal = byId("mapModal");
  if (!modal || modal.classList.contains("hidden")) {
    return;
  }

  modal.classList.add("hidden");
  modal.setAttribute("aria-hidden", "true");
  mapReturnFocus?.focus();
}

function wireMapModal() {
  byId('pinCenter').addEventListener('click', () => {
    precisionMap.fire('click', { latlng: precisionMap.getCenter() });
  });
  byId("closeMapModal").addEventListener("click", closeMapModal);
  byId("mapModal").addEventListener("click", (event) => {
    if (event.target.id === "mapModal") {
      closeMapModal();
    }
  });
  document.addEventListener('keydown', event => {
    const modal = byId('mapModal');
    if (modal.classList.contains('hidden')) return;
    if (event.key === 'Escape') { event.preventDefault(); closeMapModal(); }
    if (event.key === 'Tab') {
      const focusable = [...modal.querySelectorAll('button, a[href], input, select, [tabindex="0"]')].filter(element => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length);
      const first = focusable[0]; const last = focusable.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
}

function refreshRechargeVisibility() {
  function toggleSource(id, hidden) {
    const controls = byId(id);
    controls.classList.toggle('hidden', hidden);
    for (const input of controls.querySelectorAll('input')) {
      // Half-edited values must not pause a plan after the source is off.
      if (hidden && !input.validity.valid) {
        const range = input.closest('.range-control')?.querySelector('input[type="range"]');
        input.value = range?.value ?? (input.id === 'baseSunHours'
          ? state.assumptions.baseSunHours : state.alternator.maxOutputWatts ?? '');
      }
      input.disabled = hidden;
    }
  }
  toggleSource('solarControls', !state.solar.enabled && resolveComponentValue('solarWatts', 0).value === 0);
  toggleSource('alternatorControls', !state.alternator.enabled && resolveComponentValue('alternatorWatts', 0).value === 0);
  refreshSolarPrecisionUi();
}

function refreshAssumptionUi() {
  for (const key of ['baseSunHours', 'inverterEfficiencyPct', 'inverterIdleWatts', 'dcEfficiencyPct']) {
    byId(key).value = String(state.assumptions[key]);
  }
  updateLoadCard("fridge");
}

function buildManualSelectOptions() {
  MANUAL_SELECT_CONFIG.forEach((config) => {
    const select = byId(config.selectId);
    if (!select) {
      return;
    }

    const currentSelection = state.manualComponents[config.key] ?? "auto";
    const tiers = state.componentTiers[config.tierKey].filter(tier => tier <= 20000);
    let exact = byId(`${config.selectId}Exact`);
    if (!exact) {
      exact = document.createElement('input');
      exact.id = `${config.selectId}Exact`;
      exact.type = 'number';
      exact.min = config.includeZero ? '0' : '1';
      exact.max = '20000';
      exact.step = 'any';
      exact.placeholder = `Exact ${config.unit}`;
      exact.setAttribute('aria-label', `${select.parentElement.querySelector('span').textContent} exact rating (${config.unit})`);
      const field = document.createElement('div');
      field.className = 'manual-rating';
      const label = select.parentElement;
      label.before(field);
      field.append(label, exact);
      exact.addEventListener('input', () => {
        if (!exact.checkValidity()) return;
        state.manualComponents[config.key] = exact.value === '' ? 'auto' : String(Number(exact.value));
        buildManualSelectOptions();
        calculate();
      });
    }

    const options = ['<option value="auto">Use input / sized value</option>'];

    if (config.includeZero) {
      options.push('<option value="0">None</option>');
    }

    tiers.forEach((tier) => {
      options.push(`<option value="${tier}">${tier} ${config.unit}</option>`);
    });

    if (currentSelection !== 'auto' && currentSelection !== '0' && !tiers.includes(Number(currentSelection))) {
      options.push(`<option value="${Number(currentSelection)}">${Number(currentSelection)} ${config.unit} (custom)</option>`);
    }
    select.innerHTML = options.join("");
    if (select.querySelector(`option[value="${currentSelection}"]`)) {
      select.value = currentSelection;
    } else {
      select.value = "auto";
      state.manualComponents[config.key] = "auto";
    }

    select.onchange = () => {
      state.manualComponents[config.key] = select.value;
      exact.value = select.value === 'auto' ? '' : select.value;
      calculate();
    };

    if (exact !== document.activeElement) exact.value = select.value === 'auto' ? '' : select.value;
    manualSelectSetters[config.key] = (value) => {
      if (select.querySelector(`option[value="${value}"]`)) {
        select.value = String(value);
      } else {
        select.value = "auto";
      }
      exact.value = select.value === 'auto' ? '' : select.value;
    };
  });
}

function resetManualSelections() {
  COMPONENT_KEYS.forEach((key) => {
    state.manualComponents[key] = "auto";
    if (manualSelectSetters[key]) {
      manualSelectSetters[key]("auto");
    }
  });
}

function refreshComponentModeVisibility() {
  const fields = byId("manualComponentControls");
  fields.classList.toggle("hidden", state.componentMode !== "manual");
  fields.querySelectorAll("input").forEach(input => { input.disabled = state.componentMode !== "manual"; });
}

function wireComponentModeToggle() {
  const container = byId("componentModeToggle");
  const buttons = [...container.querySelectorAll("button[data-mode]")];

  const setMode = (mode, silent = false) => {
    state.componentMode = mode;
    buttons.forEach((button) => { button.classList.toggle("active", button.dataset.mode === mode); button.setAttribute("aria-pressed", String(button.dataset.mode === mode)); });
    refreshComponentModeVisibility();

    if (!silent) {
      calculate();
    }
  };

  buttons.forEach((button) => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });

  byId("clearManualComponents").addEventListener("click", () => {
    resetManualSelections();
    calculate();
  });

  setMode(state.componentMode, true);
  return (mode) => setMode(mode, true);
}

function resolveComponentValue(key, autoValue) {
  const manualValue = state.manualComponents[key];
  const hasOverride = state.componentMode === "manual" && manualValue !== "auto";

  return {
    value: hasOverride ? Number(manualValue) : autoValue,
    manual: hasOverride
  };
}

function setBatteryDefaults(chemistry, voltage) {
  const previous = CHEMISTRY[state.chemistry];
  const next = CHEMISTRY[chemistry];
  for (const key of ['dischargeMinTempF','dischargeMaxTempF','taperStartPct']) {
    if (state.trip[key] === previous[key]) state.trip[key] = next[key];
  }
  state.trip.nmcVerified = false;
  if (state.trip.chargeMaxTempF === previous.maxChargeTemp) state.trip.chargeMaxTempF = next.maxChargeTemp;
  state.chemistry = chemistry;
  state.voltage = voltage;
  state.trip.nominalVoltage = next.nominal * voltage / 12;
  state.trip.chargeVoltage = next.charging * voltage / 12;
}

function sanitizeTierArray(value, fallback) {
  if (!Array.isArray(value)) {
    return fallback;
  }

  const sanitized = value
    .map((item) => Number(item))
    .filter((item) => Number.isFinite(item) && item > 0)
    .sort((a, b) => a - b);

  if (sanitized.length === 0) {
    return fallback;
  }

  return [...new Set(sanitized)];
}

function buildSettingsPayload() {
  return {
    version: 2,
    componentMode: state.componentMode,
    manualComponents: Object.fromEntries(Object.entries(state.manualComponents).map(([key, value]) => [key, value === "auto" ? value : Number(value)])),
    assumptions: { ...cloneValue(state.assumptions), pvWattsApiKey: "DEMO_KEY" },
    componentTiers: cloneValue(state.componentTiers),
    defaults: {
      trip: cloneValue(state.trip),
      customLoads: DEVICE_LIBRARY.filter(device => !BUILTIN_IDS.has(device.id)).map(device => ({ ...cloneValue(state.loads[device.id]), id: device.id, name: device.name, watts: device.watts })),
      solar: {
        ...cloneValue(state.solar),
        precision: cloneValue({
          enabled: state.solarPrecision.enabled,
          month: state.solarPrecision.month,
          lat: state.solarPrecision.lat,
          lon: state.solarPrecision.lon,
          hasPinned: state.solarPrecision.hasPinned
        })
      },
      // Include equivalent watts for readers of older settings files.
      alternator: { powerWatts: chargerOutput(state.alternator, state.trip.chargeVoltage).outputWatts, ...state.alternator },
      fridge: {
        averageTempF: state.fridgeAverageTempF,
        nightTempF: state.fridgeNightTempF,
        tempUnit: state.fridgeTempUnit,
        precision: cloneValue(state.fridgePrecision)
      },
      battery: {
        autonomyDays: state.autonomyDays,
        chemistry: state.chemistry,
        voltage: state.voltage,
        installedAh: state.installedAh
      },
      loads: DEVICE_LIBRARY.filter(device => BUILTIN_IDS.has(device.id)).reduce((acc, device) => {
        acc[device.id] = cloneValue(state.loads[device.id]);
        return acc;
      }, {})
    },
    notes: {
      description:
        "Edit this JSON and import it in the app to tune assumptions. Fridge supports manual daytime temperature or precision climate mode (month + pinned map spot) using historical monthly high/low averages, solar precision mode can pull PVWatts monthly sun-hours from pinned location, and AC loads include inverter efficiency + idle overhead."
    }
  };
}

function downloadSettingsFile() {
  const payload = buildSettingsPayload();
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "vanlife-power-settings.json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);

  byId("settingsStatus").textContent = "Complete plan exported. API keys excluded.";
}

function applySettingsFromPayload(payload) {
  validateSettings(payload);
  byId('includePins').checked = false;
  showDriving = false;
  solarRequestNonce += 1;
  resetFridgeClimateState();

  if (payload.assumptions) {
    const previousYears = state.assumptions.fridgeClimateLookbackYears;
    for (const key of Object.keys(DEFAULT_ASSUMPTIONS)) {
      if (payload.assumptions[key] !== undefined) {
        state.assumptions[key] = key === 'exposureMultipliers'
          ? { ...state.assumptions.exposureMultipliers, ...payload.assumptions[key] }
          : cloneValue(payload.assumptions[key]);
      }
    }
    if (previousYears !== state.assumptions.fridgeClimateLookbackYears) fridgeClimateCache.clear();
    state.solar.efficiencyPct = state.assumptions.panelSystemEfficiencyPct;
    state.solarPrecision.monthlySunHours = null;
    state.solarPrecision.lastFetchedKey = '';
  }

  if (payload.componentTiers && typeof payload.componentTiers === "object") {
    Object.keys(state.componentTiers).forEach((key) => {
      state.componentTiers[key] = sanitizeTierArray(payload.componentTiers[key], state.componentTiers[key]);
    });
  }

  if (payload.defaults && typeof payload.defaults === "object") {
    if (payload.defaults.solar && typeof payload.defaults.solar === "object") {
      const solar = payload.defaults.solar;
      state.solar.watts = clamp(Number(solar.watts ?? state.solar.watts), 0, 20000);
      state.solar.efficiencyPct = clamp(
        toPositiveNumber(solar.efficiencyPct, state.solar.efficiencyPct),
        1,
        100
      );

      if (Object.hasOwn(state.assumptions.exposureMultipliers, solar.exposure)) {
        state.solar.exposure = solar.exposure;
      }

      state.solar.enabled = Boolean(solar.enabled ?? state.solar.enabled);

      if (solar.precision && typeof solar.precision === "object") {
        state.solarPrecision.enabled = Boolean(solar.precision.enabled ?? state.solarPrecision.enabled);
        state.solarPrecision.month = clamp(
          Number(solar.precision.month ?? state.solarPrecision.month),
          1,
          12
        );
        state.solarPrecision.lat = clamp(
          Number(solar.precision.lat ?? state.solarPrecision.lat),
          -85,
          85
        );
        state.solarPrecision.lon = clamp(
          Number(solar.precision.lon ?? state.solarPrecision.lon),
          -180,
          180
        );
        state.solarPrecision.hasPinned = Boolean(
          solar.precision.hasPinned ?? state.solarPrecision.hasPinned
        );
        state.solarPrecision.status = "idle";
        state.solarPrecision.error = "";
        state.solarPrecision.monthlySunHours = null;
        state.solarPrecision.lastFetchedKey = "";
      }
    }

    if (payload.defaults.fridge && typeof payload.defaults.fridge === "object") {
      const fridge = payload.defaults.fridge;
      resetFridgeClimateState();
      state.fridgeAverageTempF = clamp(
        Number(fridge.averageTempF ?? state.fridgeAverageTempF),
        MIN_FRIDGE_TEMP_F,
        MAX_FRIDGE_TEMP_F
      );
      if (fridge.nightTempF !== undefined) state.fridgeNightTempF = fridge.nightTempF;
      if (typeof fridge.tempUnit === "string" && ["f", "c"].includes(fridge.tempUnit.toLowerCase())) {
        state.fridgeTempUnit = fridge.tempUnit.toLowerCase();
      }

      if (fridge.precision && typeof fridge.precision === "object") {
        state.fridgePrecision.enabled = Boolean(fridge.precision.enabled ?? state.fridgePrecision.enabled);
        state.fridgePrecision.month = clamp(
          Number(fridge.precision.month ?? state.fridgePrecision.month),
          1,
          12
        );
        state.fridgePrecision.lat = clamp(
          Number(fridge.precision.lat ?? state.fridgePrecision.lat),
          -85,
          85
        );
        state.fridgePrecision.lon = clamp(
          Number(fridge.precision.lon ?? state.fridgePrecision.lon),
          -180,
          180
        );
        if (fridge.precision.elevationFt !== undefined) state.fridgePrecision.elevationFt = fridge.precision.elevationFt;
        state.fridgePrecision.hasPinned = Boolean(
          fridge.precision.hasPinned ?? state.fridgePrecision.hasPinned
        );
        fridgeElevationStatus = "idle";
      }
    } else if (
      payload.defaults.solar &&
      typeof payload.defaults.solar === "object" &&
      payload.defaults.solar.averageTempF !== undefined
    ) {
      // Backward compatibility with older settings files.
      state.fridgeAverageTempF = payload.defaults.solar.averageTempF;
    }

    if (payload.defaults.alternator && typeof payload.defaults.alternator === "object") {
      const alternator = payload.defaults.alternator;
      state.alternator.enabled = Boolean(alternator.enabled ?? state.alternator.enabled);
      if (alternator.outputAmps != null) setChargerRating('A', alternator.outputAmps);
      else if (alternator.powerWatts != null) setChargerRating('W', alternator.powerWatts);
      if (alternator.example === 'renogy40') state.alternator.example = alternator.example;
      if (alternator.maxOutputWatts != null) state.alternator.maxOutputWatts = alternator.maxOutputWatts;
      else if (alternator.powerWatts != null || alternator.outputAmps != null) delete state.alternator.maxOutputWatts;
      state.alternator.driveHoursDay = clamp(
        Number(alternator.driveHoursDay ?? state.alternator.driveHoursDay),
        0,
        24
      );
      // Older files have one daily duration and no per-day schedule.
      if (alternator.driveHoursDay != null && !payload.defaults.trip?.schedule) {
        for (const day of state.trip.schedule) day.driveHours = state.alternator.driveHoursDay;
      }
    }

    if (payload.defaults.battery && typeof payload.defaults.battery === "object") {
      const battery = payload.defaults.battery;
      state.autonomyDays = clamp(Number(battery.autonomyDays ?? state.autonomyDays), 1, 30);
      state.installedAh = clamp(Number(battery.installedAh ?? state.installedAh), 1, 20000);

      const chemistry = battery.chemistry ?? state.chemistry;
      const voltage = battery.voltage ?? state.voltage;
      if (chemistry !== state.chemistry || voltage !== state.voltage) setBatteryDefaults(chemistry, voltage);
    }

    if (payload.defaults.loads && typeof payload.defaults.loads === "object") {
      DEVICE_LIBRARY.forEach((device) => {
        const nextLoad = payload.defaults.loads[device.id];
        if (!nextLoad || typeof nextLoad !== "object") {
          return;
        }

        for (const key of ['customWatts', 'customDutyFactor', 'measuredWh', 'quantity', 'startHour', 'powerPath', 'surgeWatts']) {
          if (nextLoad[key] !== undefined) state.loads[device.id][key] = nextLoad[key];
        }
        state.loads[device.id].enabled = Boolean(nextLoad.enabled ?? state.loads[device.id].enabled);
        state.loads[device.id].hours =
          device.id === "fridge"
            ? device.fixedDailyHours || 24
            : clamp(Number(nextLoad.hours ?? state.loads[device.id].hours), 0, 24);

        if (device.supportsLightType && ["led", "halogen"].includes(nextLoad.lightType)) {
          state.loads[device.id].lightType = nextLoad.lightType;
        }
      });
    }
  }

  if (payload.defaults?.customLoads) {
    for (const device of [...DEVICE_LIBRARY].filter(device => !BUILTIN_IDS.has(device.id))) {
      loadUiMap.get(device.id)?.card.remove(); loadUiMap.delete(device.id);
      DEVICE_LIBRARY.splice(DEVICE_LIBRARY.indexOf(device), 1); delete state.loads[device.id];
    }
    payload.defaults.customLoads.forEach(addCustomLoad);
  }
  if (payload.defaults?.trip) {
    const imported = payload.defaults.trip;
    // Legacy plans have an explicit fixed window. Ignore unknown UI keys.
    for (const key of Object.keys(state.trip)) {
      if (Object.hasOwn(imported, key)) state.trip[key] = cloneValue(imported[key]);
    }
    if (imported.daylightHours != null && imported.autoDaylight == null) state.trip.autoDaylight = false;
  }
  if (payload.componentMode) state.componentMode = payload.componentMode;
  if (payload.manualComponents) for (const key of COMPONENT_KEYS) {
    if (payload.manualComponents[key] !== undefined) state.manualComponents[key] = String(payload.manualComponents[key]);
  }
  if (JSON.stringify(buildSettingsPayload()) !== presetSignature) showActivePreset(null);
  setComponentModeUi(state.componentMode);
  renderTripControls();
  DEVICE_LIBRARY.forEach(refreshLoadDetails);
  refreshAssumptionUi();
  setSolarToggleUi(state.solar.enabled);
  setAlternatorToggleUi(state.alternator.enabled);
  setExposureUi(state.solar.exposure);
  uiSetters.solarWatts(state.solar.watts);
  uiSetters.solarEfficiency(state.solar.efficiencyPct);
  syncChargerControls();
  uiSetters.driveHoursDay(Number(formatValue(state.alternator.driveHoursDay)));
  uiSetters.autonomyDays(state.autonomyDays);
  uiSetters.installedAh(state.installedAh);

  byId("chemistry").value = state.chemistry;
  byId("batteryVoltage").value = String(state.voltage);

  DEVICE_LIBRARY.forEach((device) => {
    const ui = loadUiMap.get(device.id);
    if (!ui) {
      return;
    }

    if (ui.slider) {
      ui.slider.value = String(state.loads[device.id].hours);
    }
    updateLoadCard(device.id);
  });

  updateMapSelectionLabel();

  buildManualSelectOptions();
  refreshRechargeVisibility();
  refreshSolarPrecisionUi();
  if (state.solarPrecision.enabled && state.solarPrecision.hasPinned) {
    ensureSolarPrecisionData();
  }
  if (state.fridgePrecision.enabled && state.fridgePrecision.hasPinned) {
    scheduleFridgeClimateResolve(80);
  }
  calculate();
}

function applyPreset(presetName) {
  const preset = PRESETS[presetName];
  if (!preset) {
    return;
  }

  // Discard temporary weather settings along with the test schedule.
  showDriving = false;
  if (scenarioBaseline) Object.assign(state.trip, scenarioBaseline);
  resetScenario();
  applyingPreset = true;
  solarRequestNonce += 1;

  DEVICE_LIBRARY.forEach((device) => {
    const presetValue = preset.loads[device.id];
    if (!presetValue) {
      return;
    }

    Object.assign(state.loads[device.id], { customWatts: null, customDutyFactor: null, quantity: 1, measuredWh: null,
      surgeWatts: null, ...LOAD_DEFAULTS[device.id] });
    state.loads[device.id].enabled = presetValue.enabled;
    state.loads[device.id].hours =
      device.id === "fridge" ? device.fixedDailyHours || 24 : presetValue.hours;

    if (device.supportsLightType && presetValue.lightType) {
      state.loads[device.id].lightType = presetValue.lightType;
    }

    const ui = loadUiMap.get(device.id);
    if (ui) {
      if (ui.slider) {
        ui.slider.value = String(state.loads[device.id].hours);
      }
      updateLoadCard(device.id);
    }
  });

  state.solar.enabled = preset.solar.enabled;
  state.solar.watts = preset.solar.watts;
  state.solar.efficiencyPct = preset.solar.efficiencyPct;
  state.assumptions.panelSystemEfficiencyPct = preset.solar.efficiencyPct;
  state.solar.exposure = preset.solar.exposure;
  if (preset.solarPrecision) {
    state.solarPrecision = {
      ...state.solarPrecision,
      ...cloneValue(preset.solarPrecision),
      status: "idle",
      monthlySunHours: null,
      error: "",
      lastFetchedKey: ""
    };
  } else {
    state.solarPrecision.enabled = false;
    solarRequestNonce += 1;
    state.solarPrecision.status = "idle";
    state.solarPrecision.error = "";
    state.solarPrecision.monthlySunHours = null;
    state.solarPrecision.lastFetchedKey = "";
  }
  state.trip.linkClimate = false;
  state.fridgeAverageTempF = preset.fridgeAverageTempF ?? state.assumptions.temperatureBaselineF;
  state.fridgeNightTempF = null;
  if (preset.fridgePrecision) {
    state.fridgePrecision = cloneValue(preset.fridgePrecision);
  }
  fridgeElevationStatus = "idle";
  resetFridgeClimateState();
  updateLoadCard("fridge");

  state.alternator = cloneValue(preset.alternator);

  state.autonomyDays = preset.autonomyDays;
  setBatteryDefaults(preset.chemistry, preset.voltage);
  state.installedAh = preset.installedAh;
  state.trip.schedule = [];
  renderTripControls();
  DEVICE_LIBRARY.forEach(refreshLoadDetails);
  resetManualSelections();
  setComponentModeUi('auto');

  setSolarToggleUi(state.solar.enabled);
  setAlternatorToggleUi(state.alternator.enabled);
  setExposureUi(state.solar.exposure);

  uiSetters.solarWatts(state.solar.watts);
  uiSetters.solarEfficiency(state.solar.efficiencyPct);
  syncChargerControls();
  uiSetters.driveHoursDay(state.alternator.driveHoursDay);
  uiSetters.autonomyDays(state.autonomyDays);
  uiSetters.installedAh(state.installedAh);

  byId("chemistry").value = state.chemistry;
  byId("batteryVoltage").value = String(state.voltage);

  showActivePreset(presetName);

  refreshRechargeVisibility();
  refreshSolarPrecisionUi();
  if (state.solarPrecision.enabled && state.solarPrecision.hasPinned) {
    ensureSolarPrecisionData();
  }
  if (state.fridgePrecision.enabled && state.fridgePrecision.hasPinned) {
    scheduleFridgeClimateResolve(80);
  }
  updateMapSelectionLabel();
  calculate();
  presetSignature = JSON.stringify(buildSettingsPayload());
  applyingPreset = false;
}

function showActivePreset(presetName) {
  state.activePreset = presetName;
  byId('presets').querySelectorAll('.preset-btn').forEach(button => {
    const active = button.dataset.preset === presetName;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  byId('presetNote').textContent = presetName
    ? 'Pick a starting setup for appliances, charging and battery size.'
    : 'Switching setups replaces your edits. Appliances you added stay.';
}

function wirePresetButtons() {
  byId("presets").querySelectorAll(".preset-btn").forEach((button) => {
    button.addEventListener("click", () => {
      rememberPlan();
      applyPreset(button.dataset.preset);
      showUndo();
    });
  });
}

function updateBreakdown(entries) {
  const container = byId("breakdown");

  if (entries.length === 0) {
    container.innerHTML = '<p class="empty-breakdown">Enable loads to see what is driving your battery needs.</p>';
    return;
  }

  const sorted = [...entries].sort((a, b) => b.wh - a.wh);
  const peak = sorted[0].wh || 1;

  container.innerHTML = sorted
    .map((entry) => {
      const width = (entry.wh / peak) * 100;

      return `
        <article class="break-row">
          <div class="break-top">
            <span>${escapeHtml(entry.name)}</span>
            <span>${formatEnergy(entry.wh)}</span>
          </div>
          <div class="break-track">
            <div class="break-fill" style="width: ${width.toFixed(1)}%"></div>
          </div>
        </article>
      `;
    })
    .join("");
}

function addLoadDetails(card, device) {
  const config = state.loads[device.id];
  const details = document.createElement('details');
  details.className = 'load-details';
  details.innerHTML = `<summary aria-label="${escapeHtml(device.name)} details">Details</summary>
    <p class="load-note">${escapeHtml(device.note)}</p>
    <div class="planning-fields">
      <label>Quantity<input required data-detail="quantity" type="number" min="1" max="20" step="1" value="${config.quantity ?? 1}" /></label>
      ${device.id !== 'fridge' ? `<label>Start time<select data-detail="startHour">${timeOptions(config.startHour ?? 9)}</select></label>` : ''}
      <label>Power connection<select data-detail="powerPath"><option value="dc">Direct DC</option><option value="usb">USB / DC converter</option><option value="ac">AC inverter</option></select></label>
      ${device.id !== 'fridge' ? `<label>Time drawing full power (%)<input required data-detail="customDutyFactor" type="number" min="0" max="100" step="any" value="${getDeviceDutyFactor(device) * 100}" /></label>` : ''}
      <label>Measured Wh/day per device<input data-detail="measuredWh" type="number" min="0" max="100000" step="any" placeholder="Optional" value="${config.measuredWh ?? ''}" /></label>
      <label>Startup / peak watts per device<input data-detail="surgeWatts" type="number" min="0" max="30000" step="any" placeholder="Use running watts" value="${config.surgeWatts ?? ''}" /></label>
    </div>
    <p class="load-note">If you’ve measured 24 hours of use at the device, enter it above. This replaces the daily estimate.${device.id === 'fridge' ? '' : ' Hours still control when the device runs. With zero hours we spread measured use over the day.'}</p>`;
  const options = card.querySelector('.load-options');
  details.querySelector('.load-note').after(...options.children);
  details.querySelector('[data-detail="powerPath"]').value = config.powerPath ?? 'dc';
  details.querySelectorAll('[data-detail]').forEach(input => {
    input.setAttribute('aria-label', `${device.name}: ${input.parentElement.firstChild.textContent.trim()}`);
    input.addEventListener('input', () => {
      if (!input.checkValidity()) return;
      const key = input.dataset.detail;
      const value = key === 'powerPath' ? input.value : input.value === '' ? null : Number(input.value) / (key === 'customDutyFactor' ? 100 : 1);
      state.loads[device.id][key] = value;
      updateLoadCard(device.id);
      calculate();
    });
  });
  options.append(details);
  if (device.id === 'starlink') {
    const label = document.createElement('label');
    label.className = 'select-field';
    label.innerHTML = `Hardware preset<select data-starlink-preset aria-label="Starlink hardware preset"><option value="custom" disabled>Custom watts</option><option value="">Generic (65 W)</option><option value="32">Mini (32 W planning average)</option><option value="88">Standard 4 (88 W planning average)</option></select>`;
    label.querySelector('select').addEventListener('change', ({ target }) => {
      config.customWatts = target.value === '' ? null : Number(target.value);
      config.surgeWatts = target.value === '32' ? 60 : null;
      updateLoadCard(device.id);
      calculate();
    });
    details.append(label);
    const note = document.createElement('p'); note.className = 'load-note';
    note.innerHTML = `Manufacturer averages are <a href="https://www.starlink.com/public-files/specification_sheet_mini.pdf" target="_blank" rel="noopener">25–40 W for Mini</a> and <a href="https://starlink.com/public-files/specification_sheet_standard4.pdf" target="_blank" rel="noopener">75–100 W for Standard 4</a>. The Mini preset uses its 60 W input rating for peak sizing. Its USB-C accessory requires a 100 W USB-PD supply.`;
    details.append(note);
  }
  const pin = card.querySelector('[data-change-location]');
  if (pin) pin.addEventListener('click', () => openMapModal('fridge', pin));
  if (!BUILTIN_IDS.has(device.id)) {
    const remove = document.createElement('button');
    remove.type = 'button'; remove.className = 'text-btn'; remove.textContent = 'Remove appliance';
    remove.setAttribute('aria-label', 'Remove appliance ' + device.name);
    remove.addEventListener('click', () => {
      DEVICE_LIBRARY.splice(DEVICE_LIBRARY.indexOf(device), 1);
      delete state.loads[device.id]; loadUiMap.delete(device.id); card.remove();
      byId('customLoadName').setCustomValidity('');
      byId('customLoadName').focus();
      calculate();
    });
    card.append(remove);
  }
}

function refreshLoadDetails(device) {
  const card = loadUiMap.get(device.id)?.card;
  if (!card) return;
  const load = state.loads[device.id];
  for (const input of card.querySelectorAll('[data-detail]')) {
    if (input !== document.activeElement) {
      if (input.dataset.detail === 'startHour' && ![...input.options].some(opt => opt.value === String(load.startHour))) {
        input.innerHTML = timeOptions(load.startHour);
      }
      input.value = input.dataset.detail === 'customDutyFactor' ? formatValue(getDeviceDutyFactor(device) * 100, 6) : load[input.dataset.detail] ?? '';
    }
  }
  const preset = card.querySelector('[data-starlink-preset]');
  if (preset) preset.value = load.customWatts == null ? '' : [32, 88].includes(load.customWatts) ? String(load.customWatts) : 'custom';
}

function addCustomLoad(load) {
  const device = { id: load.id, name: load.name, watts: load.watts ?? 50, dutyFactor: 1,
    note: 'Enter measured operating watts or daily energy. Choose how and when it is powered.',
    maxHours: 24, step: 0.25, defaultOn: true, defaultHours: 1 };
  DEVICE_LIBRARY.push(device);
  state.loads[device.id] = { enabled: true, hours: 1, lightType: null, customWatts: null,
    quantity: 1, measuredWh: null, startHour: 18, powerPath: 'dc', surgeWatts: null, ...load };
  const group = byId('group-custom');
  group.hidden = false;
  group.open = true;
  group.append(createLoadCard(device));
}

function ensureTripSchedule() {
  while (state.trip.schedule.length < state.trip.days) state.trip.schedule.push({
    solarFactor: 1, driveHours: state.alternator.driveHoursDay, driveStartHour: 10, shoreHours: 0, shoreStartHour: 18
  });
}

function timeOptions(value) {
  const hours = Array.from({length: 48}, (_, i) => i / 2);
  // Keep nonstandard times from imported plans until the user changes them.
  if (!hours.includes(value)) hours.push(value);
  return hours.sort((a, b) => a - b).map(h => {
    const minutes = Math.min(1439, Math.round(h * 60));
    const time = [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, '0')).join(':');
    return `<option value="${h}" ${h === value ? 'selected' : ''}>${time}</option>`;
  }).join('');
}

function renderTripControls() {
  ensureTripSchedule();
  for (const key of Object.keys(state.trip)) {
    const input = byId(key === 'days' ? 'tripDays' : key);
    if (!input) continue;
    if (input.type === 'checkbox') input.checked = state.trip[key];
    else if (input !== document.activeElement) input.value = state.trip[key] ?? '';
  }
  const wrap = byId('tripSchedule');
  wrap.innerHTML = `<table class="plan-table"><caption>Daily charging schedule</caption><thead><tr><th>Day</th><th>Solar %</th><th>Drive h</th><th>Start</th><th>Shore h</th><th>Start</th></tr></thead><tbody>${state.trip.schedule.slice(0, state.trip.days).map((day, index) => `<tr><th scope="row">${index + 1}</th>${[
    ['solarFactor', formatValue(day.solarFactor * 100, 8), 120, 'solar percent'],
    ['driveHours', formatValue(day.driveHours, 4), 24, 'driving hours'],
    ['driveStartHour', day.driveStartHour, LATEST_START_HOUR, 'drive start hour'],
    ['shoreHours', day.shoreHours, 24, 'shore hours'],
    ['shoreStartHour', day.shoreStartHour, LATEST_START_HOUR, 'shore start hour']
  ].map(([key, value, max, label]) => {
    const attrs = `data-day="${index}" data-day-key="${key}" aria-label="Day ${index + 1} ${label}"`;
    const field = key.endsWith('StartHour') ? `<select ${attrs}>${timeOptions(value)}</select>`
      : `<input type="number" required ${attrs} min="0" max="${max}" step="any" value="${value}" />`;
    return `<td data-label="${label}">${field}</td>`;
  }).join('')}</tr>`).join('')}</tbody></table>`;
  wrap.querySelectorAll('input,select').forEach(input => input.addEventListener('input', () => {
    if (!input.checkValidity() || input.value === '') return;
    state.trip.schedule[Number(input.dataset.day)][input.dataset.dayKey] = Number(input.value) / (input.dataset.dayKey === 'solarFactor' ? 100 : 1);
    resetScenario();
    calculate();
  }));
}

function syncClimate() {
  const pin = state.solarPrecision;
  if (!state.trip.linkClimate || !pin.enabled || !pin.hasPinned) return;
  const fridge = state.fridgePrecision;
  const moved = !fridge.hasPinned || fridge.lat !== pin.lat || fridge.lon !== pin.lon;
  Object.assign(fridge, {enabled: true, hasPinned: true, month: pin.month, lat: pin.lat, lon: pin.lon});
  resetFridgeClimateState();
  if (moved || fridgeElevationStatus === 'loading') {
    fridgeElevationStatus = 'loading';
    fridge.elevationFt = null;
    resolveFridgeElevationFromPin(pin.lat, pin.lon);
  }
  scheduleFridgeClimateResolve();
  updateLoadCard('fridge');
}

function unlinkClimate() {
  state.trip.linkClimate = false;
  byId('linkClimate').checked = false;
}

function refreshPlanningInputs() {
  const pin = state.solarPrecision;
  const auto = state.trip.autoDaylight && pin.enabled && pin.hasPinned;
  const daylight = byId('daylightHours');
  daylight.disabled = auto;
  if (daylight !== document.activeElement) daylight.value = String(effectiveDaylight());
  byId('daylightNote').textContent = auto
    ? `${monthLabel(pin.month)} at your solar pin · about ${effectiveDaylight()} hours of daylight. Uncheck for manual entry.`
    : state.trip.autoDaylight ? 'Using manual hours until you pin a solar location.' : 'Using your manual daylight window.';
  byId('agmSettings').hidden = state.chemistry !== 'agm';
  byId('nmcCheck').hidden = state.chemistry !== 'nmc';
  const duration = state.trip.days === 1 ? '1 day' : state.trip.days + ' days';
  byId('shareSummary').textContent = `Share ${duration}, equipment, appliances and settings. ${byId('includePins').checked ? 'Pinned locations included.' : 'Location coordinates excluded.'}`;
  clearShareLink();
  document.querySelectorAll?.('[data-scenario]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.scenario === activeScenario)));
  byId('scenarioInfo').textContent = scenarioLabels[activeScenario] || 'Each test starts from your original schedule. You can restore it afterward.';
  byId('restoreScenario').hidden = !scenarioBaseline;
}

const scenarioLabels = {
  sunny: 'All days at 100% of your solar baseline. Driving and shore time stay as planned.',
  cloudy: 'First three days or the whole trip if shorter · 15% solar, no driving or shore power.',
  winter: 'Winter example · 50% solar, up to 8 hours of daylight and a 35°F battery. Check the charge cutoff.',
  parked: 'Stationary camping · no driving or shore power for the entire trip. Solar stays as planned.'
};

function resetScenario() {
  scenarioBaseline = null;
  activeScenario = '';
}

function changeScenario(name) {
  showDriving = false;
  ensureTripSchedule();
  if (!scenarioBaseline) {
    const { schedule, autoDaylight, daylightHours, batteryTempF } = state.trip;
    scenarioBaseline = cloneValue({schedule, autoDaylight, daylightHours, batteryTempF});
  }
  Object.assign(state.trip, cloneValue(scenarioBaseline));
  activeScenario = name;
  if (name === 'winter') {
    state.trip.daylightHours = Math.min(8, effectiveDaylight());
    state.trip.autoDaylight = false;
    state.trip.batteryTempF = 35;
  }
  state.trip.schedule.slice(0, state.trip.days).forEach((day, i) => {
    if (name === 'sunny') day.solarFactor = 1;
    if (name === 'winter') day.solarFactor = 0.5;
    if (name === 'cloudy' && i < 3) day.solarFactor = 0.15;
    if ((name === 'cloudy' && i < 3) || name === 'parked') day.driveHours = day.shoreHours = 0;
  });
  if (!name) resetScenario();
  renderTripControls();
  calculate();
}

function rememberPlan() {
  undoPlan = buildSettingsPayload();
  undoScenario = scenarioBaseline && {name: activeScenario, baseline: cloneValue(scenarioBaseline)};
}

function showUndo() {
  byId('undoDriving').hidden = !undoPlan || undoPlan !== drivingUndo;
  byId('undoPanel').hidden = byId('undoSizes').hidden = !undoPlan;
  if (undoPlan) {
    const previous = undoPlan.defaults;
    const oldAh = undoPlan.componentMode === 'manual' && undoPlan.manualComponents.batteryAh !== 'auto'
      ? undoPlan.manualComponents.batteryAh : previous.battery.installedAh;
    byId('undoSummary').textContent = `Previous plan · ${oldAh} Ah, ${previous.trip.days} days. Undo restores all earlier inputs.`;
  }
}

function wireScenarioControls() {
  document.querySelectorAll('[data-scenario]').forEach(b => b.addEventListener('click', () => changeScenario(b.dataset.scenario)));
  byId('restoreScenario').addEventListener('click', () => changeScenario(''));
  byId('resetSchedule').addEventListener('click', () => {
    showDriving = false;
    rememberPlan();
    if (scenarioBaseline) Object.assign(state.trip, scenarioBaseline);
    resetScenario();
    state.trip.schedule = [];
    renderTripControls(); calculate(); showUndo();
  });
  for (const id of ['undoPlan', 'undoSizes', 'undoDriving']) byId(id).addEventListener('click', () => {
    if (!undoPlan) return;
    showDriving = false;
    resetScenario();
    if (undoScenario) {
      activeScenario = undoScenario.name;
      scenarioBaseline = undoScenario.baseline;
      undoScenario = null;
    }
    applySettingsFromPayload(undoPlan);
    undoPlan = null;
    showUndo();
  });
}

function wireChart() {
  const range = byId('chartHour');
  range.addEventListener('input', () => {
    inspectedHour = range.value === range.max ? 'end' : range.valueAsNumber;
    refreshInspection();
  });
  byId('jumpLow').addEventListener('click', () => {
    inspectedHour = 'low';
    refreshInspection();
  });
}

function showNavWarning(message) {
  byId('navWarningText').textContent = message;
  byId('navWarning').hidden = !message;
}

function pauseInvalid() {
  if (!document.querySelector) return false;
  const t = state.trip;
  let reason = '';
  invalidField?.removeAttribute('aria-invalid');
  invalidField = document.querySelector('main input[type="number"]:invalid');
  if (!invalidField) {
    if (t.dischargeMinTempF > t.dischargeMaxTempF) {
      invalidField = byId('dischargeMinTempF');
      reason = 'Minimum discharge temperature exceeds the maximum.';
    } else if (state.chemistry !== 'agm' && t.chargeMaxTempF != null && t.chargeCutoffF > t.chargeMaxTempF) {
      invalidField = byId('chargeCutoffF');
      reason = 'Minimum charge temperature exceeds the maximum.';
    } else if (t.batterySurgeAmps != null && t.batterySurgeAmps < t.maxDischargeAmps) {
      invalidField = byId('batterySurgeAmps');
      reason = 'Battery surge current must be at least the continuous rating.';
    } else if (t.inverterSurgeWatts != null && state.componentMode === 'manual' &&
        state.manualComponents.inverterWatts !== 'auto' && t.inverterSurgeWatts < Number(state.manualComponents.inverterWatts)) {
      invalidField = byId('inverterSurgeWatts');
      reason = 'Inverter surge rating is below the continuous rating.';
    }
  }
  const invalid = Boolean(invalidField);
  byId('inputIssue').hidden = byId('saveIssue').hidden = !invalid;
  byId('settingsStatus').hidden = invalid;
  byId('results').classList.toggle('paused', invalid);
  for (const key of ['sharePlan', 'downloadSettings', 'printPlan', 'saveCopy']) byId(key).disabled = invalid;
  if (invalid) {
    invalidField.setAttribute('aria-invalid', 'true');
    byId('driveShareNote').hidden = true;
    byId('driveTarget').textContent = 'Check your inputs';
    for (const id of ['driveTargetWhy','driveTripMinimum','driveOutcome','driveCharge']) byId(id).textContent = '';
    byId('driveMarker').hidden = true;
    byId('driveOutcome').parentElement.hidden = true;
    byId('saveDriving').disabled = byId('matchDriving').disabled = byId('previewDrive').disabled = true;
    byId('driveEstimate').textContent = 'Driving estimate paused until the inputs are valid.';
    byId('driveNote').textContent = '';
    byId('chargerConversion').textContent = '';
    const label = invalidField.getAttribute('aria-label') || invalidField.labels?.[0]?.textContent.trim() || 'Input';
    byId('issueText').textContent = 'Results paused. ' + (reason || label + ' — ' + invalidField.validationMessage);
    clearShareLink();
    byId('tripVerdict').textContent = 'Check your inputs';
    showNavWarning('Check inputs');
    byId('navDailyUse').textContent = 'Paused';
    byId('navBattery').textContent = '—';
    byId('loadTotal').textContent = 'Paused';
    byId('loadMath').textContent = '';
    for (const group of LOAD_GROUPS) byId(`total-${group.id}`).textContent = '—';
    for (const ui of loadUiMap.values()) ui.total.textContent = '—';
    byId('bankHint').textContent = 'Fix invalid entries to resume sizing.';
    byId('applySuggested').disabled = byId('syncInstalled').disabled = true;
    clearTimeout(savedPlanTimer);
  }
  return invalid;
}

function wireValidation() {
  document.addEventListener('input', event => {
    if (event.target.matches('input[type="number"]:invalid')) pauseInvalid();
  });
  byId('fixInput').addEventListener('click', () => {
    if (!invalidField) return;
    for (let parent = invalidField.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    invalidField.scrollIntoView({block: 'center'});
    invalidField.focus();
    invalidField.reportValidity();
  });
}

const COPY_KEY = PLAN_STORAGE_KEY + '-copy';
let activeStorageKey = PLAN_STORAGE_KEY;
let lastSavedPlan;
const SHARE_LIMIT = 150000;
let shareRequest;

function clearShareLink() {
  if (!shareRequest) return;
  // Compression and clipboard writes may still be pending when the plan
  // changes or a user withdraws permission to include their coordinates.
  shareRequest = null;
  const link = byId('shareLink');
  link.classList.add('hidden');
  link.value = '';
  byId('settingsStatus').textContent = 'Copy a new link to share the current settings.';
}

function savePlan() {
  if (initializing || previewingShare || invalidField) return;
  const payload = buildSettingsPayload();
  if (scenarioBaseline) payload.localTest = { name: activeScenario, baseline: scenarioBaseline };
  // Closing a stale tab must not overwrite newer edits made in another tab.
  const serialized = JSON.stringify(payload);
  if (serialized === lastSavedPlan) return;
  if (safeLocalStorageSet(activeStorageKey, serialized)) {
    lastSavedPlan = serialized;
  } else {
    byId('settingsStatus').textContent = 'Autosave unavailable. Export a file to keep this plan.';
  }
}

function sharedPayload(includePins) {
  const payload = buildSettingsPayload();
  delete payload.assumptions.pvWattsApiKey;
  delete payload.notes;
  if (includePins) return payload;
  const { solar, fridge, trip } = payload.defaults;
  if (solar.precision.enabled && solar.precision.hasPinned) {
    payload.assumptions.baseSunHours = getSolarSunHoursModel().baseHours;
    trip.daylightHours = effectiveDaylight();
    trip.autoDaylight = false;
  }
  if (fridge.precision.enabled && fridge.precision.hasPinned) {
    const {dayTempF, nightTempF} = computeFridgeThermalModel();
    Object.assign(fridge, {averageTempF: dayTempF, nightTempF});
  }
  for (const source of [solar, fridge]) {
    source.precision = { enabled: false, hasPinned: false, month: source.precision.month };
  }
  trip.linkClimate = false;
  return payload;
}

async function encodePlan(payload) {
  let bytes = new TextEncoder().encode(JSON.stringify(payload));
  if (bytes.length > SHARE_LIMIT) throw new Error('Plan too large to share. Export the settings file instead.');
  let prefix = '';
  if (typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    prefix = 'z.';
  }
  return prefix + btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
}

async function decodePlan(encoded) {
  if (encoded.length > SHARE_LIMIT * 2) throw new Error('Link too large.');
  const compressed = encoded.startsWith('z.');
  let bytes = Uint8Array.from(atob(compressed ? encoded.slice(2) : encoded), c => c.charCodeAt(0));
  if (compressed) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const output = new Uint8Array(SHARE_LIMIT);
    let n = 0;
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      if (n + value.length > SHARE_LIMIT) {
        await reader.cancel();
        throw new Error('Plan too large.');
      }
      output.set(value, n);
      n += value.length;
    }
    bytes = output.subarray(0, n);
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function showSavedCopy() {
  byId('sharedBanner').hidden = false;
  byId('sharedNote').textContent = 'Editing your saved copy. Your original plan is separate.';
  byId('settingsStatus').textContent = 'Changes save to this copy in your browser.';
  byId('saveCopy').hidden = true;
  byId('openCopy').hidden = true;
}

async function loadInitialPlan() {
  const url = new URL(window.location.href);
  previewingShare = url.hash.startsWith('#plan=');
  const copy = safeLocalStorageGet(COPY_KEY);
  byId('openCopy').hidden = !copy;
  try {
    if (previewingShare) {
      byId('sharedBanner').hidden = false;
      byId('settingsStatus').textContent = 'Preview only. Save a copy to keep changes in this browser.';
      applySettingsFromPayload(await decodePlan(url.hash.slice(6)));
    } else {
      if (url.searchParams.get('copy') === '1') {
        if (copy) {
          activeStorageKey = COPY_KEY;
          showSavedCopy();
        } else {
          url.searchParams.delete('copy');
          history.replaceState(history.state, '', url);
          byId('sharedBanner').hidden = false;
          byId('sharedNote').textContent = 'No saved copy was found in this browser. Your own plan is shown below.';
          byId('saveCopy').hidden = byId('returnPlan').hidden = true;
        }
      }
      const stored = safeLocalStorageGet(activeStorageKey);
      if (stored) {
        const payload = JSON.parse(stored);
        const test = payload.localTest;
        if (test && Object.hasOwn(scenarioLabels, test.name) && Array.isArray(test.baseline?.schedule)) {
          const {schedule, autoDaylight, daylightHours, batteryTempF} = test.baseline;
          const baseline = {schedule, autoDaylight, daylightHours, batteryTempF};
          validateSettings({defaults: {trip: baseline}});
          scenarioBaseline = baseline;
          activeScenario = test.name;
        }
        applySettingsFromPayload(payload);
      }
    }
  } catch {
    previewingShare = true;
    byId('sharedBanner').hidden = false;
    byId('settingsStatus').textContent = 'Autosave paused.';
    byId('sharedNote').textContent = 'Could not open that plan. Autosave is paused to protect your saved data.';
  }
}

function wireSharing() {
  byId('includePins').addEventListener('change', refreshPlanningInputs);
  byId('saveCopy').addEventListener('click', () => {
    if (invalidField || initializing) return;
    if (safeLocalStorageGet(COPY_KEY) && !window.confirm('Replace the previously saved copy? Your original plan will stay separate.')) return;
    const copy = JSON.stringify(buildSettingsPayload());
    if (!safeLocalStorageSet(COPY_KEY, copy)) {
      byId('sharedNote').textContent = 'Storage unavailable. Export a settings file to keep this plan.';
      return;
    }
    activeStorageKey = COPY_KEY;
    lastSavedPlan = copy;
    previewingShare = false;
    history.replaceState(null, '', '?copy=1');
    showSavedCopy();
  });
  document.addEventListener('click', event => {
    const anchor = event.target.closest('a[href^="#"]');
    if (!anchor || event.defaultPrevented || event.button !== 0 ||
        event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const target = byId(anchor.hash.slice(1));
    if (!target) return;
    // Some browsers leave targets inside disclosures hidden. Shared plans
    // also need to keep their encoded fragment when jumping between sections.
    for (let details = target.closest('details'); details; details = details.parentElement.closest('details')) {
      details.open = true;
    }
    if (!previewingShare) return;
    event.preventDefault();
    target.scrollIntoView();
    target.focus({preventScroll: true});
  });
  window.addEventListener('hashchange', (event) => {
    if (!location.hash.startsWith('#plan=') && !new URL(event.oldURL).hash.startsWith('#plan=')) return;
    if (!previewingShare) savePlan();
    previewingShare = true;
    location.reload();
  });
  byId('sharePlan').addEventListener('click', async () => {
    if (invalidField || initializing) return;
    const status = byId('settingsStatus');
    const link = byId('shareLink');
    const request = shareRequest = {};
    try {
      const url = new URL(window.location.href);
      url.search = '';
      url.hash = 'plan=' + await encodePlan(sharedPayload(byId('includePins').checked));
      if (shareRequest !== request) return;
      link.value = url.href;
      link.classList.remove('hidden');
      try {
        await navigator.clipboard.writeText(link.value);
        if (shareRequest !== request) return;
        status.textContent = 'Link copied. Recipients open a separate preview.';
      } catch {
        if (shareRequest !== request) return;
        link.focus();
        link.select();
        status.textContent = 'Select and copy this link to share a preview.';
      }
    } catch (error) {
      if (shareRequest !== request) return;
      clearShareLink();
      status.textContent = error.message;
    }
  });
}

function wirePlanningControls() {
  for (const key of Object.keys(state.trip).filter(key => key !== 'schedule')) {
    const input = byId(key === 'days' ? 'tripDays' : key);
    if (!input) continue;
    input.addEventListener('input', () => {
      if (!input.checkValidity()) return;
      state.trip[key] = input.type === 'checkbox' ? input.checked : input.value === '' ? null : Number(input.value);
      if (['days','daylightHours','autoDaylight','batteryTempF'].includes(key)) resetScenario();
      if (['nominalVoltage','chargeVoltage','chargeCutoffF','chargeMaxTempF','dischargeMinTempF','dischargeMaxTempF'].includes(key)) {
        state.trip.nmcVerified = false;
        byId('nmcVerified').checked = false;
      }
      if (key === 'days') renderTripControls();
      if (key === 'linkClimate' && input.checked) syncClimate();
      if (key === 'interiorOffsetF') updateLoadCard('fridge');
      calculate();
    });
  }
  for (const key of ['baseSunHours', 'inverterEfficiencyPct', 'inverterIdleWatts', 'dcEfficiencyPct']) {
    const input = byId(key);
    input.addEventListener('input', () => {
      if (!input.checkValidity()) return;
      state.assumptions[key] = Number(input.value);
      calculate();
    });
  }
  wireScenarioControls();
  wireChart();
  wireValidation();
  byId('customLoadName').addEventListener('input', event => event.target.setCustomValidity(''));
  byId('addLoadForm').addEventListener('submit', event => {
    event.preventDefault();
    const field = byId('customLoadName');
    const name = field.value.trim();
    if (!name) {
      field.value = '';
      return field.reportValidity();
    }
    if (DEVICE_LIBRARY.filter(device => !BUILTIN_IDS.has(device.id)).length >= 30) {
      field.setCustomValidity('Remove an appliance before adding more than 30 custom appliances.');
      return field.reportValidity();
    }
    addCustomLoad({ id: `custom-${crypto.randomUUID()}`, name, watts: 50 });
    byId('customLoadName').value = ''; calculate();
    loadUiMap.get(DEVICE_LIBRARY.at(-1).id).wattEdit.focus();
  });
  byId('applySuggested').addEventListener('click', () => {
    const suggestion = lastPlan?.suggestion;
    if (!suggestion || invalidField) return;
    rememberPlan();
    setPlannedComponent('batteryAh', suggestion.battery.value);
    for (const key of ['solarWatts', 'alternatorWatts']) {
      if (suggestion[key] !== lastPlan.config[key]) setPlannedComponent(key, suggestion[key]);
    }
    buildManualSelectOptions();
    calculate();
    showUndo();
  });
  wireSharing();
  byId('printPlan').addEventListener('click', () => window.print());
  byId('importPlan').addEventListener('click', () => byId('uploadSettings').click());
}

function makeLoadProfile() {
  const fridge = computeFridgeThermalModel();
  const dayStart = 7;
  const dayEnd = dayStart + 24 * state.assumptions.fridgeDayWeight;
  const fridgeHourlyWh = Array.from({ length: 24 }, (_, hour) => {
    const dayFraction = [-24, 0].reduce((overlap, offset) =>
      overlap + Math.max(0, Math.min(hour + 1, dayEnd + offset) - Math.max(hour, dayStart + offset)), 0);
    return fridge.watts * (fridge.dayDuty * dayFraction + fridge.nightDuty * (1 - dayFraction));
  });
  return buildLoadProfile(DEVICE_LIBRARY.map(device => {
    const load = state.loads[device.id];
    return { ...load, id: device.id, name: device.name, watts: getDeviceWatts(device, load),
      dutyFactor: getDeviceDutyFactor(device),
      hourlyWh: device.id === 'fridge' && load.measuredWh == null ? fridgeHourlyWh : undefined };
  }), { inverterEfficiency: state.assumptions.inverterEfficiencyPct / 100,
    dcEfficiency: state.assumptions.dcEfficiencyPct / 100,
    inverterIdleWatts: state.assumptions.inverterIdleWatts, inverterOnHours: state.trip.inverterOnHours });
}

function sizeController(solarWatts, chargeVoltage) {
  return pickSize(solarWatts / chargeVoltage * 1.25, state.componentTiers.solarChargerAmps);
}

function makeSystem(profile) {
  const selected = {};
  selected.batteryAh = resolveComponentValue('batteryAh', state.installedAh);
  selected.solarWatts = resolveComponentValue('solarWatts', state.solar.enabled ? state.solar.watts : 0);
  const charger = chargerOutput(state.alternator, state.trip.chargeVoltage);
  selected.alternatorWatts = resolveComponentValue('alternatorWatts', state.alternator.enabled ? charger.outputWatts : 0);
  const usingExample = state.alternator.enabled && !selected.alternatorWatts.manual && state.alternator.example === 'renogy40';
  if (usingExample && !renogyCompatible()) selected.alternatorWatts.value = 0;
  const controllerSize = sizeController(selected.solarWatts.value, state.trip.chargeVoltage);
  selected.solarChargerAmps = resolveComponentValue('solarChargerAmps', controllerSize.value);
  selected.shoreAmps = resolveComponentValue('shoreAmps', state.trip.shoreAmps);
  const inverterSize = pickSize(Math.max(
    profile.continuousAcWatts * 1.25,
    (state.trip.inverterSurgeWatts ?? 0) < profile.peakAcWatts ? profile.peakAcWatts : 0,
    state.trip.inverterOnHours > 0 ? 600 : 0
  ), state.componentTiers.inverterWatts);
  selected.inverterWatts = resolveComponentValue('inverterWatts', inverterSize.value);
  const sun = getSolarSunHoursModel();
  const config = { ...state.trip, batteryAh: selected.batteryAh.value, solarWatts: selected.solarWatts.value,
    solarChargerAmps: selected.solarChargerAmps.value, alternatorWatts: selected.alternatorWatts.value,
    shoreAmps: selected.shoreAmps.value, chemistry: state.chemistry, dod: CHEMISTRY[state.chemistry].dod,
    daylightHours: effectiveDaylight(), alternatorEfficiency: usingExample ? RENOGY_40.efficiency : state.assumptions.alternatorEfficiencyPct / 100,
    sunHours: sun.adjustedHours, solarEfficiency: state.solar.efficiencyPct / 100,
    chargeEfficiency: (state.trip.chargeEfficiencyPct ?? STORAGE_EFFICIENCY_PCT[state.chemistry]) / 100 };
  return { selected, config, sun, controllerSize, inverterSize, usingExample };
}

function sumDays(trip, key) {
  return trip.daily.reduce((sum, day) => sum + day[key], 0);
}

function sizePlannedBank(requiredAh) {
  const size = pickSize(Math.max(1, requiredAh), state.componentTiers.batteryAh);
  return size.value > MAX_BANK_AH ? { ...size, value: size.required, exceeds: true } : size;
}

function effectiveDaylight() {
  const pin = state.solarPrecision;
  return state.trip.autoDaylight && pin.enabled && pin.hasPinned
    ? daylightForMonth(pin.lat, pin.month) : state.trip.daylightHours;
}

function withPanels(config, watts, selected) {
  const solarChargerAmps = selected.solarChargerAmps.manual ? config.solarChargerAmps : sizeController(watts, config.chargeVoltage).value;
  return { ...config, solarWatts: watts, solarChargerAmps };
}

// Try the strongest permitted sources to bound the bank search. Then find the
// smallest listed upgrades that actually work during this schedule's windows.
function suggestSetup(config, selected, profile, schedule, trip, tripMinimum, minimumAh) {
  if (!Number.isFinite(minimumAh) || minimumAh > MAX_BANK_AH) return null;
  const enabled = trip.chargeAllowed || config.powerLoadsDuringLockout;
  const panelOptions = enabled && config.solarWatts > 0 && config.solarChargerAmps > 0 &&
    config.daylightHours > 0 && config.sunHours > 0 && schedule.some(day => day.solarFactor)
    ? state.componentTiers.solarWatts.filter(w => w > config.solarWatts && w <= config.roofSolarMax) : [];
  // Applying a replacement selects a custom charger, even when the current
  // unit is the Renogy example. Check the vehicle budget on that same basis.
  const replacementEfficiency = state.assumptions.alternatorEfficiencyPct / 100;
  const vehicleLimit = (config.vehicleMaxWatts ?? 0) * replacementEfficiency;
  const driveOptions = enabled && config.alternatorWatts > 0 && schedule.some(day => day.driveHours)
    ? state.componentTiers.alternatorWatts.filter(w => w > config.alternatorWatts && w <= Math.min(20000, vehicleLimit)) : [];
  const solar = [config.solarWatts, ...panelOptions], drive = [config.alternatorWatts, ...driveOptions];
  const system = (panel, dc) => ({
    ...withPanels(config, panel, selected), alternatorWatts: dc,
    alternatorEfficiency: dc === config.alternatorWatts ? config.alternatorEfficiency : replacementEfficiency
  });
  const base = tripMinimum.possible ? sizePlannedBank(Math.max(minimumAh, tripMinimum.value)) : null;
  const floor = sizePlannedBank(minimumAh);
  let battery = base;
  if (base?.value !== floor.value && (panelOptions.length || driveOptions.length)) {
    const best = sizeBatteryForTrip(system(solar.at(-1), drive.at(-1)), profile, schedule);
    if (best.possible) battery = sizePlannedBank(Math.max(minimumAh, best.value));
  }
  if (!battery) return null;
  const test = (panel, dc) => {
    const candidate = { ...system(panel, dc), batteryAh: battery.value };
    const result = simulateTrip(candidate, profile, schedule);
    return result.passes ? { battery, solarWatts: panel, alternatorWatts: dc,
      solarChargerAmps: candidate.solarChargerAmps, result } : null;
  };
  if (base?.value === battery.value) return test(config.solarWatts, config.alternatorWatts);
  function smallest(tiers, trial) {
    let left = 0, right = tiers.length - 1, match = null;
    while (left <= right) {
      const mid = Math.floor((left + right) / 2);
      const option = trial(tiers[mid]);
      if (option) { match = option; right = mid - 1; }
      else left = mid + 1;
    }
    return match;
  }
  // Prefer a single change and keep the vehicle charger where possible.
  const single = smallest(panelOptions, w => test(w, config.alternatorWatts))
    ?? smallest(driveOptions, w => test(config.solarWatts, w));
  if (single) return single;
  const pair = smallest(driveOptions, w => test(solar.at(-1), w));
  return pair && smallest(panelOptions, w => test(w, pair.alternatorWatts));
}

function setPlannedComponent(key, value) {
  if (resolveComponentValue(key, value).manual) {
    state.manualComponents[key] = String(value);
  } else if (key === 'batteryAh') {
    state.installedAh = value;
    uiSetters.installedAh(value);
  } else if (key === 'solarWatts') {
    state.solar.watts = value;
    uiSetters.solarWatts(value);
  } else if (key === 'alternatorWatts') {
    // A suggested replacement has its own watt rating.
    delete state.alternator.maxOutputWatts;
    setChargerRating('W', value);
    syncChargerControls();
  }
}

function renderComparison({suggestion, minimumBank, config, selected, schedule, profile, trip, faults, drivingOnly}) {
  const sync = byId('syncInstalled');
  sync.disabled = !minimumBank || faults.length > 0 || minimumBank.value === config.batteryAh;
  sync.textContent = minimumBank && !faults.length
    ? `${minimumBank.value === config.batteryAh ? 'Already using' : 'Try'} ${minimumBank.value} Ah with my chargers`
    : 'Size the battery with my chargers';
  byId('bankHint').textContent = !profile.dailyWh ? 'Turn on an appliance to get a size.'
    : faults.length ? 'Resolve the equipment conflict before applying sizes.'
    : minimumBank ? 'This size covers your trip and your backup goal with the charging setup you entered.'
    : 'Changing battery size alone won’t meet both goals. Check your charging schedule and reserve.';
  const chargerChanges = suggestion && (suggestion.solarWatts !== config.solarWatts || suggestion.alternatorWatts !== config.alternatorWatts);
  const row = (label, bank, panels, dc, result) =>
    `<tr class="${label === 'Suggested' || label === 'New chargers' ? 'recommended' : ''}"><th scope="row">${label}</th><td>${formatValue(bank)}</td><td>${formatValue(panels)}</td><td>${formatValue(dc)}</td><td class="${result.minimumSocPct < trip.reservePct + 5 ? 'narrow' : ''}">${result.minimumSocPct.toFixed(1)}%</td><td>${result.daily.at(-1).endSocPct.toFixed(1)}%</td></tr>`;
  let rows = row(drivingOnly ? 'Driving only' : 'Current', config.batteryAh, config.solarWatts, config.alternatorWatts, trip);
  if (minimumBank && !faults.length && minimumBank.value !== config.batteryAh &&
      (!suggestion || minimumBank.value !== suggestion.battery.value || suggestion.solarWatts !== config.solarWatts || suggestion.alternatorWatts !== config.alternatorWatts)) {
    rows += row('Bank only', minimumBank.value, config.solarWatts, config.alternatorWatts,
      simulateTrip({...config, batteryAh: minimumBank.value}, profile, schedule));
  }
  const same = suggestion && suggestion.battery.value === config.batteryAh &&
    suggestion.solarWatts === config.solarWatts && suggestion.alternatorWatts === config.alternatorWatts;
  if (suggestion && !same) rows += row(chargerChanges ? 'New chargers' : 'Suggested', suggestion.battery.value, suggestion.solarWatts, suggestion.alternatorWatts, suggestion.result);
  byId('comparison').innerHTML = `<table><thead><tr><th>Setup</th><th>Ah</th><th>Solar W</th><th>DC-DC W</th><th>Low</th><th>End</th></tr></thead><tbody>${rows}</tbody></table>`;
  const mppt = suggestion && suggestion.solarChargerAmps !== config.solarChargerAmps ? ` Includes a ${suggestion.solarChargerAmps} A controller.` : '';
  byId('suggestedSystem').textContent = !profile.dailyWh ? 'Turn on an appliance to compare battery sizes.'
    : faults.length ? 'Resolve the equipment warnings before comparing sizes.'
    : same ? 'Your setup meets both energy goals. No upgrade suggested.'
    : chargerChanges ? 'Upgrading your charging setup lets you use a smaller battery and still meet both goals.' + mppt
    : suggestion ? 'The suggested size covers both goals without changing your chargers.'
    : 'No tested setup meets both goals. Check charging windows, start charge and battery limits.';
  if (suggestion && suggestion.result.minimumSocPct < trip.reservePct + 5) {
    const margin = Math.max(0, suggestion.result.minimumSocPct - trip.reservePct);
    byId('suggestedSystem').textContent += ` Only ${margin.toFixed(1)} percentage points above reserve at the low. Try a larger bank for extra margin.`;
  }
  byId('applySuggested').textContent = chargerChanges ? 'Try new chargers and battery' : 'Try suggested battery';
  // A replacement charger would conflict with the guide's selected model.
  if (drivingOnly && chargerChanges) byId('suggestedSystem').textContent += ' Save the driving schedule first to try a charger upgrade.';
  byId('applySuggested').hidden = byId('applySuggested').disabled = !suggestion || same || (drivingOnly && chargerChanges);

  const probes = [];
  if (!faults.length && profile.dailyWh > 0) {
    const test = (name, candidate, days = schedule) => {
      const other = simulateTrip(candidate, profile, days);
      const saved = trip.unservedWh - other.unservedWh;
      const gain = other.minimumSocPct - trip.minimumSocPct;
      probes.push({name, score: saved + gain * trip.capacityWh / 100, effect: saved > 0.5
        ? formatEnergy(saved) + ' less unmet' : gain > 0.05 ? '+' + gain.toFixed(1) + ' points at low' : 'No change at low'});
    };
    if (config.batteryAh <= MAX_BANK_AH - 100) test('+100 Ah battery', {...config, batteryAh: config.batteryAh + 100});
    if (config.solarWatts > 0 && config.solarWatts + 100 <= config.roofSolarMax) test('+100 W solar', withPanels(config, config.solarWatts + 100, selected));
    if (config.alternatorWatts && schedule.some(d => d.driveHours > 0 && d.driveHours <= 23.5)) {
      test('+30 min per drive', config, schedule.map(day => day.driveHours && day.driveHours <= 23.5
        ? {...day, driveHours: day.driveHours + 0.5} : day));
    }
    probes.sort((a, b) => b.score - a.score);
  }
  byId('alternatives').innerHTML = (probes.length ? '<h4>Change one thing</h4>' +
    probes.map(p => `<p><span>${p.name}</span><strong>${p.effect}</strong></p>`).join('') : '') +
    (config.vehicleMaxWatts == null && config.alternatorWatts > 0
      ? '<small>DC-DC size held fixed. Enter available vehicle power in Battery &amp; charging details to test upgrades.</small>' : '');
}

function lowestSample(trip) {
  return trip.samples.reduce((low, point) => point.socPct < low.socPct ? point : low);
}

// Describe the interval leading into the inspected point, using the simulation's
// actual generation windows (including overnight driving and shore connections).
function explainHour(flow, time, soc, previousSoc) {
  if (!time) return 'This is the charge you start with. Change it in Trip.';
  const day = flow[Math.ceil(time / 24) - 1];
  const segment = day.find(s => s.end >= time);
  const sources = [];
  if (segment.solarWh > 0) sources.push('solar power');
  if (segment.alternatorWh > 0) sources.push('the alternator');
  if (segment.shoreWh > 0) sources.push('shore power');
  const input = sources.join(' and ');
  if (soc > previousSoc) return `Charge rose because ${input} supplied more than your appliances used.`;
  if (soc < previousSoc) return sources.length
    ? `Charge fell because your appliances used more than ${input} supplied.`
    : 'Your appliances drew from the battery while there was no charging.';
  if (soc >= 99.999) return 'The battery is full. It can’t store any more energy.';
  if (segment.loadWh > segment.solarWh + segment.alternatorWh + segment.shoreWh) {
    return 'The battery couldn’t supply the remaining demand. Check the warnings and daily energy table.';
  }
  return sources.length ? 'Charge held steady. Your available power covered the demand.'
    : 'Charge held steady with no power going in or out.';
}

function refreshInspection() {
  if (!lastPlan) return;
  const { trip, flow } = lastPlan;
  const max = trip.daily.length * 24;
  // The exact low can fall between the slider's whole-hour stops.
  const time = inspectedHour === 'low' ? lowestSample(trip).hour
    : inspectedHour === 'end' ? max : clamp(inspectedHour, 0, max);
  const samples = trip.samples;
  const index = samples.findIndex(s => s.hour >= time);
  const right = samples[index], left = samples[Math.max(0, index - 1)];
  const fraction = (time - left.hour) / (right.hour - left.hour || 1);
  const soc = left.socPct + (right.socPct - left.socPct) * fraction;
  const when = time === max ? 'Trip end' : time === 0 ? 'Day 1, 00:00' : formatTripTime(time);
  const label = `${when} · ${soc.toFixed(1)}% left`;
  const range = byId('chartHour');
  range.max = String(max);
  range.value = String(Math.round(time));
  paintRange(range, label);
  byId('hourReason').textContent = explainHour(flow, time, soc, left.socPct);
  byId('hourReadout').textContent = label;
  const { x, y } = chartAxes(trip);
  byId('cursorLayer').setAttribute('transform', `translate(${x(time)} 0)`);
  byId('camper').setAttribute('transform', `translate(0 ${y(soc)})`);
}

function chartAxes(trip) {
  const x = hour => 42 + hour / (trip.daily.length * 24) * 500;
  const y = soc => 154 - soc * 1.3;
  return { x, y };
}

function chartLine(trip) {
  const { x, y } = chartAxes(trip);
  const path = trip.samples.map((sample, index) => `${index ? 'L' : 'M'}${x(sample.hour).toFixed(1)},${y(sample.socPct).toFixed(1)}`).join(' ');
  return { x, y, path };
}

function renderChart(trip) {
  const { x, y, path } = chartLine(trip);
  const low = lowestSample(trip);
  const breach = trip.firstReserveHour;
  const gap = Math.max(0, trip.reserveWh - trip.minimumSocPct * trip.capacityWh / 100);
  const days = trip.daily.length;
  const lowestTime = low.hour === 0 ? 'At departure' : low.hour === days * 24 ? 'At trip end' : formatTripTime(low.hour);
  const endCharge = trip.daily.at(-1).endSocPct.toFixed(1);
  const reserve = formatValue(trip.reservePct, 2);
  const typeLimit = trip.reservePct > state.trip.reservePct + 1e-7;
  const note = [];
  if (breach != null) {
    const when = breach === 0 ? 'at departure' : `on ${formatTripTime(breach)}`;
    note.push(`Below reserve ${when}. At the lowest point you’re ${formatEnergy(gap)} short of your target.`);
  }
  if (typeLimit) note.push(`Your battery type raises the minimum from ${state.trip.reservePct}% to ${reserve}%.`);
  byId('lowestNote').textContent = note.join(' ');
  const svg = byId('batteryChart');
  const ticks = Math.min(days, days > 5 && svg.clientWidth < 380 ? 4 : days > 9 ? 6 : 7);
  const tickLabels = Array.from({length: ticks}, (_, i) => {
    const day = ticks === 1 ? 1 : 1 + Math.round(i * (days - 1) / (ticks - 1));
    // Leave space between the first day label and the 0% tick on small charts.
    const position = clamp(x((day - 0.5) * 24), 80, 510);
    return `<text x="${position}" y="181" text-anchor="middle">Day ${day}</text>`;
  }).join('');
  const description = `Battery charge over ${days} ${days === 1 ? 'day' : 'days'}. Lowest charge ${trip.minimumSocPct.toFixed(1)}% (${lowestTime}). ${endCharge}% left at trip end. Reserve ${reserve}%.`;
  svg.innerHTML = `<title>${description}</title>
    <defs>
      <linearGradient id="chargeFill" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0%" stop-color="var(--chart-line)" stop-opacity=".24"/>
        <stop offset="100%" stop-color="var(--chart-line)" stop-opacity=".015"/>
      </linearGradient>
    </defs>
    ${[0, 50, 100].map(soc => `<line x1="42" x2="542" y1="${y(soc)}" y2="${y(soc)}" class="chart-grid"/><text x="17" text-anchor="end" y="${y(soc) + 5}">${soc}%</text>`).join('')}
    ${days > 10 ? '' : Array.from({length: days - 1}, (_, i) => `<path d="M${x((i+1)*24)} 24V154" class="chart-divider"/>`).join('')}
    <path d="${path} L542,154 H42 Z" fill="url(#chargeFill)"/>
    <rect x="42" y="${y(trip.reservePct)}" width="500" height="${154 - y(trip.reservePct)}" class="chart-reserve-area"/>
    <line x1="42" x2="542" y1="${y(trip.reservePct)}" y2="${y(trip.reservePct)}" class="chart-reserve"/>
    <path d="${path}" class="chart-battery"/>
    <circle cx="${x(low.hour)}" cy="${y(low.socPct)}" class="chart-low" r="5.5"/>
    <circle cx="542" cy="${y(trip.daily.at(-1).endSocPct)}" r="4.5" class="chart-end"/>
    ${breach == null ? '' : `<path class="chart-cross" d="M${x(breach)} 24V154"/><circle cx="${x(breach)}" cy="${y(trip.reservePct)}" r="4" class="chart-crossing"/>`}
    ${tickLabels}
    <g id="cursorLayer" aria-hidden="true">
      <path class="chart-cursor" stroke-dasharray="2 3" opacity=".7" d="M0 24V154"/>
      <g id="camper">
        <g stroke="#142f2c" stroke-width=".9" stroke-linejoin="round" fill="#fff4d9">
          <path d="M-16-20v-6l26 6Z" fill="#eab979"/>
          <path d="M-17-26.5 11-21" stroke="#fff4d9" stroke-width="2" stroke-linecap="round"/>
          <path d="M-20-6v-11q0-4 4-4h27q3 0 5 3l4 7v5q0 2-2 2h-36q-2 0-2-2Z"/>
          <path d="M-20-12h40v7h-40Z" fill="#ed583b"/>
          <path d="M-20-12h39" stroke="#fff4d9" stroke-width="1.3"/>
          <path d="M-17-18h7v5h-7Zm9 0h7v5h-7Zm9 0h6v5H1Zm8 0h5l3 5H9Z" fill="#173d3d" stroke="none"/>
          <path d="M-21-6h5v2h-5Zm37 0h5v2h-5Z" stroke="none"/>
          <circle cx="18" cy="-9" r="1.3" stroke="none"/>
          <g fill="#142f2c" stroke="#fff4d9" stroke-width="1.2">
            <circle cx="-12" cy="-4" r="3.6"/><circle cx="12" cy="-4" r="3.6"/>
          </g>
          <circle cx="-12" cy="-4" r="1.4" stroke="none"/><circle cx="12" cy="-4" r="1.4" stroke="none"/>
        </g>
      </g>
    </g>`;
  svg.setAttribute('aria-label', description);
  byId('batteryFill').setAttribute('width', String(13 * trip.daily.at(-1).endSocPct / 100));
  byId('chartSummary').innerHTML = `
    <div class="low-stat"><dt>Lowest charge</dt><dd>${trip.minimumSocPct.toFixed(1)}%<small>${lowestTime}</small></dd></div>
    <div class="end-stat"><dt>Trip end</dt><dd>${endCharge}%<small>Left after ${days} ${days === 1 ? 'day' : 'days'}</small></dd></div>
    <div class="reserve-stat"><dt>Reserve</dt><dd>${reserve}%<small>Minimum to keep</small></dd></div>`;
  byId('dailySummary').innerHTML = `<table class="plan-table"><thead><tr><th>Day</th><th>Low</th><th>End</th><th>Unmet</th></tr></thead><tbody>${trip.daily.map(d =>
    `<tr><th scope="row">${d.day}</th><td class="${d.minimumSocPct < trip.reservePct - 1e-7 ? 'below' : ''}">${d.minimumSocPct.toFixed(1)}%</td><td>${d.endSocPct.toFixed(1)}%</td><td>${formatEnergy(d.unservedWh)}</td></tr>`).join('')}</tbody></table>`;
  const columns = [
    ['loadWh', 'Demand'], ['solarWh', 'Solar'], ['alternatorWh', 'Drive'], ['shoreWh', 'Shore'],
    ['directWh', 'Direct to loads'], ['acceptedWh', 'Stored'], ['curtailedWh', 'Unused'], ['unservedWh', 'Unmet'], ['rateLossWh', 'Rate loss'], ['netWh', 'Battery change']
  ];
  byId('dailyResults').innerHTML = `<table class="plan-table"><caption>Daily energy at the battery bus</caption><thead><tr><th>Day</th>${columns.map(([, label]) => `<th>${label}</th>`).join('')}<th>End</th></tr></thead><tbody>${trip.daily.map(day => `<tr><th scope="row">${day.day}</th>${columns.map(([key]) => `<td>${formatEnergy(day[key])}</td>`).join('')}<td>${day.endSocPct.toFixed(1)}%</td></tr>`).join('')}</tbody></table><p class="assumption-note">Stored is energy accepted after charging losses. Unused is generating capacity the loads and battery could not take. Unmet is demand the system could not power.</p>`;
}

function renogyCompatible() {
  const { nominalVoltage, chargeVoltage } = state.trip;
  return state.voltage === 12 && ['lifepo4', 'agm'].includes(state.chemistry) &&
    nominalVoltage >= 9 && nominalVoltage <= 16 && chargeVoltage >= 9 && chargeVoltage <= 16;
}

function driveTime(minutes) {
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  if (!hours) return `${remaining} min`;
  return remaining ? `${hours} hr ${remaining} min` : `${hours} hr`;
}

// Keep this trial separate from both the saved settings and the main forecast.
function buildDrivePreview(plan, example, amps) {
  const { config, selected, profile } = plan;
  const charger = example ? { enabled: true, example: 'renogy40', outputAmps: amps, maxOutputWatts: RENOGY_40.outputWatts }
    : { ...state.alternator, enabled: true };
  const useOverride = !example && selected.alternatorWatts.manual;
  const renogy = !useOverride && charger.example === 'renogy40';
  const system = { ...config, solarWatts: 0, shoreAmps: 0,
    alternatorWatts: useOverride ? config.alternatorWatts : chargerOutput(charger, config.chargeVoltage).outputWatts,
    alternatorEfficiency: renogy ? RENOGY_40.efficiency : config.alternatorEfficiency };
  const days = state.trip.schedule.slice(0, state.trip.days);
  const watts = availableDriveWatts(system);
  const inverter = selected.inverterWatts.value;
  let issue = '';
  if (renogy && !renogyCompatible()) issue = 'This example needs a 12 V system with a compatible AGM or LiFePO₄ house battery.';
  else if (renogy && charger.outputAmps > config.maxChargeAmps) issue = `Your battery accepts up to ${config.maxChargeAmps} A. ` +
    (config.maxChargeAmps >= 10 ? 'Try a lower charge setting.' : 'This is below the lowest setting on the example charger.');
  else if (config.chemistry === 'nmc' && !config.nmcVerified) issue = 'Check the pack limits under Battery & charging details in Trip.';
  else if (!plan.trip.dischargeAllowed || !plan.trip.chargeAllowed) issue = 'Battery temperature is outside your operating limits. Check the temperature in Trip.';
  else if (!profile.dailyWh) issue = 'Turn on the appliances you plan to use first.';
  else if (config.startSocPct < plan.trip.reservePct) issue = 'The battery already starts below reserve. Check your starting charge in Trip.';
  else if (!watts) issue = !system.alternatorWatts ? 'Enter a charger output in While driving or choose a different charger.' : 'No vehicle power is available. Check your vehicle input in Trip.';
  else if (!config.maxChargeAmps) issue = 'The battery charge limit is zero. Check the battery settings in Trip.';
  else if (profile.continuousAcWatts > inverter || profile.peakAcWatts > Math.max(inverter, config.inverterSurgeWatts ?? 0) ||
      (!inverter && (profile.acEnergyWh || config.inverterOnHours))) issue = 'The inverter cannot power these appliances. Check Equipment first.';
  else if (profile.peakAcWatts > inverter && config.surgeRatingSeconds != null && config.startupSeconds > config.surgeRatingSeconds) {
    issue = 'Appliance startup lasts longer than the inverter surge rating. Check Equipment first.';
  }
  const targets = issue ? { dailyMinutes: null, tripMinutes: null } : drivingTargets(system, profile, days);
  return { ...targets, charger, system, profile, days, watts, example, renogy, issue };
}

function refreshDriveGuide() {
  if (!inputPlan || invalidField) return;
  if (!byId('driveGuide').open) {
    byId('forecastSwitch').hidden = true;
    return renderForecast(inputPlan);
  }
  const source = byId('driveSource');
  const compatible = renogyCompatible();
  source.querySelector('[value="renogy"]').disabled = !compatible;
  if (!compatible) source.value = 'own';
  const example = source.value === 'renogy';
  byId('exampleCurrentLabel').hidden = !example;
  const amps = Number(byId('exampleCurrent').value);
  const own = inputPlan.selected.alternatorWatts.manual ? inputPlan.config.alternatorWatts
    : chargerOutput(state.alternator, state.trip.chargeVoltage).outputWatts;
  byId('ownChargerOption').textContent = `My DC-DC charger · ${formatValue(own)} W`;
  drivePreview = buildDrivePreview(inputPlan, example, amps);
  const { system, profile, days, dailyMinutes, tripMinutes, issue, renogy } = drivePreview;
  const reserve = formatValue(inputPlan.trip.reservePct, 1);
  byId('renogyDocs').hidden = !renogy;
  byId('driveSourceNote').hidden = renogy;
  byId('driveSourceNote').textContent = !compatible
    ? 'The Renogy example needs a 12 V van and a 12 V AGM or LiFePO₄ battery. Check your charger in While driving.'
    : 'Uses the output in While driving or your Equipment override, even if driving is switched off.';
  byId('driveTarget').textContent = issue ? 'Check the setup' : dailyMinutes == null ? 'Driving alone falls short'
    : `About ${driveTime(dailyMinutes)} a day`;
  byId('driveTargetWhy').textContent = issue || (dailyMinutes == null
    ? 'Try reducing daily use, changing drive start times or adding another charging source.'
    : `To replace your ${dailyEnergy(profile.dailyWh)} and keep a ${reserve}% reserve.`);
  byId('driveTripMinimum').textContent = issue ? '' : tripMinutes == null
    ? 'Even the longest drive in the model can’t keep this trip above reserve.'
    : tripMinutes === dailyMinutes ? `This also covers your ${days.length}-day trip.`
    : tripMinutes === 0 ? `Your starting charge alone can cover this ${days.length}-day trip.`
    : `Starting at ${formatValue(system.startSocPct)}%, you could get through this ${days.length}-day trip on ${driveTime(tripMinutes)} a day by using stored charge.`;
  const range = byId('previewDrive');
  range.max = String(Math.ceil(Math.max(360, dailyMinutes ?? tripMinutes ?? 0, Number(range.value)) / 60) * 60);
  range.disabled = Boolean(issue);
  byId('driveScaleEnd').textContent = driveTime(Number(range.max));
  byId('matchDriving').hidden = dailyMinutes == null;
  byId('driveMarker').hidden = dailyMinutes == null;
  if (dailyMinutes != null) {
    const fraction = dailyMinutes / Number(range.max);
    byId('driveMarker').style.left = `calc(${fraction * 100}% + ${(0.5 - fraction) * 1.18}rem)`;
    byId('matchDriving').textContent = `Try ${driveTime(dailyMinutes)}`;
  }
  byId('matchDriving').disabled = false;
  renderDriveTrial();
}

function matchesDrivingPlan({ charger, days, example }, minutes) {
  if (state.solar.enabled || inputPlan.selected.solarWatts.manual || !state.alternator.enabled) return false;
  if (example && (inputPlan.selected.alternatorWatts.manual || state.alternator.example !== charger.example ||
      state.alternator.outputAmps !== charger.outputAmps)) return false;
  return days.every(day => !day.shoreHours && Math.abs(day.driveHours * 60 - minutes) < 1e-7);
}

function renderDriveTrial() {
  if (!drivePreview || invalidField) return;
  const { system, profile, days, dailyMinutes, issue, example } = drivePreview;
  const range = byId('previewDrive');
  const minutes = Number(range.value);
  const duration = driveTime(minutes);
  paintRange(range, duration + ' per day');
  byId('previewDuration').textContent = duration;
  const outcome = byId('driveOutcome');
  outcome.parentElement.hidden = Boolean(issue);
  if (issue) {
    byId('forecastSwitch').hidden = true;
    byId('saveDriving').disabled = true;
    return renderForecast(inputPlan);
  }
  const trial = drivingTrial(system, profile, days, minutes);
  const { trip } = trial;
  const applied = matchesDrivingPlan(drivePreview, minutes);
  const previewing = showDriving && !applied;
  byId('forecastSwitch').hidden = applied;
  byId('forecastPlan').setAttribute('aria-pressed', String(!previewing));
  byId('forecastDrive').setAttribute('aria-pressed', String(previewing));
  byId('forecastDrive').textContent = `Driving only · ${duration}/day`;
  byId('driveStatus').textContent = applied ? 'Driving only · In your plan' : 'Driving only · Preview';
  const enough = trial.passes && dailyMinutes != null &&
    (minutes >= dailyMinutes || trip.storedWh >= trip.startWh - 1e-7);
  const more = dailyMinutes != null && minutes < dailyMinutes ? ` About ${driveTime(dailyMinutes - minutes)} more per day would cover daily use.` : '';
  outcome.parentElement.classList.toggle('caution', !enough);
  byId('saveDriving').hidden = byId('saveDriving').disabled = trial.overCurrent || !previewing;
  outcome.textContent = trial.overCurrent ? 'The battery can’t supply the peak demand at these times.'
    : trip.hasUnservedLoad ? 'Some appliances run out of power.' + more
    : !trip.passes ? `You dip below reserve on day ${Math.min(days.length, Math.floor(trip.firstReserveHour / 24) + 1)}.` + more
    : enough ? 'This drive covers daily use and keeps your reserve.'
    : 'This trip works, but you draw down stored charge.' + more;
  const generation = dailyEnergy(sumDays(trip, 'alternatorWh') / days.length);
  const stored = dailyEnergy(sumDays(trip, 'acceptedWh') / days.length);
  byId('driveReserve').textContent = `${formatValue(trip.reservePct, 1)}% reserve`;
  byId('driveCharge').textContent = `Charger output up to ${generation} · Stored ${stored} · Lowest charge ${formatValue(trip.minimumSocPct, 1)}% · Trip end ${formatValue(trip.daily.at(-1).endSocPct, 1)}%`;
  if (dailyMinutes > 360) outcome.textContent += ' That’s a lot of driving. Consider using less power or adding a hookup.';
  const { path, y } = chartLine(trip);
  byId('driveCurve').innerHTML = `<path d="${path} L542,154 H42 Z" fill="currentColor" opacity=".1"/>
    <path class="chart-reserve" d="M42 ${y(trip.reservePct)}H542"/>
    <path class="chart-battery" d="${path}"/>`;
  if (!previewing) return renderForecast(inputPlan);

  const controllerSize = sizeController(0, system.chargeVoltage);
  const selected = { ...inputPlan.selected, solarWatts: { value: 0, manual: false },
    solarChargerAmps: resolveComponentValue('solarChargerAmps', controllerSize.value),
    alternatorWatts: { value: system.alternatorWatts, manual: !example && inputPlan.selected.alternatorWatts.manual } };
  // The charger can stay installed even though this schedule has no hookup hours.
  const config = { ...system, solarChargerAmps: selected.solarChargerAmps.value, shoreAmps: inputPlan.config.shoreAmps };
  renderForecast({ ...inputPlan, selected, config, controllerSize, usingExample: drivePreview.renogy,
    schedule: trial.schedule, flow: trial.flow, trip }, true);
}

function applyDrivingPreview() {
  if (!drivePreview || drivePreview.issue || invalidField || byId('saveDriving').disabled) return;
  rememberPlan();
  drivingUndo = undoPlan;
  resetScenario();
  const { charger, example } = drivePreview;
  const minutes = Number(byId('previewDrive').value);
  state.solar.enabled = false;
  state.manualComponents.solarWatts = 'auto';
  if (example) state.manualComponents.alternatorWatts = 'auto';
  state.alternator = { ...charger, driveHoursDay: minutes / 60 };
  state.trip.schedule = drivingSchedule(state.trip.schedule, minutes);
  setSolarToggleUi(false);
  setAlternatorToggleUi(true);
  syncChargerControls();
  uiSetters.driveHoursDay(Number(formatValue(state.alternator.driveHoursDay)));
  buildManualSelectOptions();
  renderTripControls();
  calculate();
  showUndo();
}

function wireDriveGuide() {
  const range = byId('previewDrive');
  const guide = byId('driveGuide');
  const loadDriveTime = () => {
    const minutes = Math.round(state.alternator.driveHoursDay * 60);
    range.max = String(Math.max(360, minutes));
    range.value = String(minutes);
  };
  guide.addEventListener('toggle', () => {
    showDriving = guide.open;
    if (guide.open) {
      loadDriveTime();
      if (state.alternator.example === 'renogy40') byId('exampleCurrent').value = String(state.alternator.outputAmps);
    }
    refreshDriveGuide();
  });
  byId('ownDriveGuide').addEventListener('click', () => {
    showDriving = true;
    byId('driveSource').value = 'own';
    loadDriveTime();
    refreshDriveGuide();
  });
  for (const id of ['driveSource', 'exampleCurrent']) byId(id).addEventListener('change', () => {
    showDriving = true;
    refreshDriveGuide();
  });
  const showTrial = () => {
    showDriving = true;
    renderDriveTrial();
  };
  onSlide(range, 5, showTrial);
  byId('matchDriving').addEventListener('click', () => {
    if (drivePreview?.dailyMinutes == null) return;
    range.value = String(drivePreview.dailyMinutes);
    showTrial();
  });
  byId('forecastDrive').addEventListener('click', showTrial);
  byId('forecastPlan').addEventListener('click', () => {
    showDriving = false;
    renderDriveTrial();
  });
  byId('saveDriving').addEventListener('click', applyDrivingPreview);

  // Editing the regular charging controls should always show their effect,
  // even if the driving guide is still expanded further up the page.
  const editPlan = event => {
    if (!showDriving || event.target.closest('#driveGuide')) return;
    if (event.type === 'keydown' && !event.key.startsWith('Arrow')) return;
    if (event.type === 'click' && !event.target.closest('button')) return;
    if (event.target.closest('#charging .recharge-block, #tripSchedule [data-day-key]:not([data-day-key="driveStartHour"]), #shoreAmps, #manualComponentControls, #componentModeToggle')) {
      showDriving = false;
    }
  };
  for (const type of ['input', 'click', 'keydown']) document.addEventListener(type, editPlan, true);
}

function renderDriveEstimate(config, schedule, trip, manual) {
  const voltage = formatValue(config.chargeVoltage);
  const { amps, watts, outputWatts } = chargerOutput(state.alternator, config.chargeVoltage);
  const available = availableDriveWatts(config);
  const fmt = value => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const equivalent = chargerUnit() === 'A' ? `${fmt(watts)} W` : `${fmt(amps)} A`;
  let conversion = `At a charging voltage of ${voltage} V, that’s ${equivalent}.`;
  const example = state.alternator.example === 'renogy40' && !manual;
  byId('exampleNotice').hidden = !example;
  byId('exampleNotice').textContent = example ? 'Renogy 12 V example. Editing the rating, unit or watt limit switches to a custom charger.' : '';
  if (example) {
    conversion = renogyCompatible() ? `At ${voltage} V, the modeled output is up to ${fmt(outputWatts)} W after the charger’s input limit.`
      : 'This 12 V charger does not match your battery settings. Its output is paused.';
  } else if (state.alternator.maxOutputWatts != null) {
    conversion += outputWatts < watts
      ? ` Your charger limits this to ${fmt(outputWatts)} W.`
      : ` Your charger’s limit is ${fmt(state.alternator.maxOutputWatts)} W.`;
  }
  if (manual) conversion = `The charger selected in Equipment supplies up to ${fmt(config.alternatorWatts)} W (${fmt(config.alternatorWatts / config.chargeVoltage)} A at ${voltage} V).`;
  if (available < config.alternatorWatts) {
    conversion += ` Available vehicle power limits output to ${fmt(available)} W.`;
  }
  if (available > config.maxChargeAmps * config.chargeVoltage) {
    conversion += ` Your battery accepts up to ${fmt(config.maxChargeAmps)} A from all sources combined.`;
  }
  byId('chargerConversion').textContent = conversion;

  const hours = state.alternator.driveHoursDay;
  const custom = schedule.some(day => day.driveHours !== hours);
  const average = sumDays(trip, 'alternatorWh') / schedule.length;
  const duration = hours > 1 && !Number.isInteger(hours) && Number.isInteger(hours * 60)
    ? driveTime(hours * 60) : hours < 1
    ? `${fmt(hours * 60)} ${hours * 60 === 1 ? 'minute' : 'minutes'}`
    : `${fmt(hours)} ${hours === 1 ? 'hour' : 'hours'}`;
  const energy = dailyEnergy(average).replace(' ', '\u00a0');
  let estimate = custom
    ? `Your driving schedule gives up to ${energy} of charger output.`
    : `Charger output up to ${energy} from ${duration} of driving.`;
  if (!schedule.some(day => day.driveHours > 0)) {
    estimate = 'No driving scheduled, so the charger adds 0 Wh/day.';
  } else if (!trip.chargeAllowed && !config.powerLoadsDuringLockout) {
    estimate = 'Driving adds 0 Wh/day at this battery temperature.';
  } else if (available === 0) {
    estimate = 'No charger output. Driving adds 0 Wh/day.';
  }
  byId('driveEstimate').textContent = estimate;
  const driveOnly = !trip.daily.some(day => day.solarWh > 0 || day.shoreWh > 0);
  const note = average <= 0 ? ''
    : !trip.chargeAllowed || !config.maxChargeAmps ? 'The charger can power appliances, but the battery cannot charge.'
    : driveOnly ? `The battery stores ${dailyEnergy(sumDays(trip, 'acceptedWh') / schedule.length)} on average after appliance use and charging losses.`
    : `After powering appliances, the battery can store up to ${formatValue(trip.chargeEfficiency * 100, 2)}% of the remaining energy.`;
  byId('driveNote').textContent = custom ? `${note} Changing the hours here replaces each day’s driving hours.`.trim() : note;
}

function calculate() {
  if (!byId('tripVerdict')) return;
  byId('peukertExponent').disabled = state.chemistry !== 'agm';
  byId('chargeCutoffF').disabled = state.chemistry === 'agm';
  if (chargerUnit() === 'A') byId('altPowerExact').max = String(MAX_CHARGER_WATTS / state.trip.chargeVoltage);
  if (pauseInvalid()) return;
  refreshPlanningInputs();
  ensureTripSchedule();
  refreshRechargeVisibility();
  const schedule = state.trip.schedule.slice(0, state.trip.days);
  const profile = makeLoadProfile();
  const system = makeSystem(profile);
  const { selected, config, sun } = system;
  const flow = prepareTrip(config, profile, schedule);
  const trip = simulateTrip(config, profile, schedule, flow);
  inputPlan = { ...system, schedule, profile, flow, trip };
  renderDriveEstimate(config, schedule, trip, selected.alternatorWatts.manual);
  byId('estimatedSunHours').textContent = `${formatValue(sun.adjustedHours)} h`;
  for (const [key, id, unit] of [['batteryAh', 'installedAh', 'Ah'], ['solarWatts', 'solarWatts', 'W'], ['alternatorWatts', 'altPower', 'W']]) {
    const component = selected[key];
    const notice = byId(`${id}Override`);
    notice.hidden = !component.manual;
    notice.textContent = component.manual
      ? `Equipment settings override this input. The forecast uses ${component.value} ${unit}. Switch to Input setup in Equipment to use this slider.` : '';
  }
  const sunInput = byId('baseSunHours');
  sunInput.disabled = sun.usingPvWatts;
  if (sunInput !== document.activeElement) sunInput.value = String(sun.baseHours);
  byId('sunHoursSource').textContent = `${sun.usingPvWatts ? 'Local data' : 'Your estimate'} gives ${formatValue(sun.baseHours)} hours before shade. With this trip’s weather and panel losses, solar can supply about ${dailyEnergy(sumDays(trip, 'solarWh') / schedule.length)}.`;
  renderLoadTotals(profile);
  updateBreakdown(profile.entries);
  refreshDriveGuide();
  if (!initializing && !applyingPreset && state.activePreset && JSON.stringify(buildSettingsPayload()) !== presetSignature) {
    showActivePreset(null);
  }
  if (!initializing) {
    clearTimeout(savedPlanTimer);
    if (!previewingShare) savedPlanTimer = setTimeout(savePlan, 250);
  }
}

// Slider input reuses the existing load profile and the guide's simulation.
// Render one consistent forecast without writing the preview into the plan.
function renderForecast(plan, drivingOnly = false) {
  const { selected, config, sun, controllerSize, inverterSize, usingExample, profile, schedule, flow, trip } = plan;
  byId('driveShareNote').hidden = !drivingOnly || byId('saveDriving').disabled;
  const tripMinimum = sizeBatteryForTrip(config, profile, schedule, MAX_BANK_AH, flow);
  const usableFraction = Math.max(0, config.startSocPct - trip.reservePct) / 100;
  const usableWhPerAh = config.nominalVoltage * batteryCapacityFactor(config) * usableFraction;
  const currents = currentDemand(flow, config.nominalVoltage);
  const noChargeCurrentLimited = backupCurrentLimited(config, profile);
  const minimumAh = sizeBackup(config, profile, state.autonomyDays, usableWhPerAh);
  const minimumBank = profile.dailyWh > 0 && Number.isFinite(minimumAh) && tripMinimum.possible
    ? sizePlannedBank(Math.max(minimumAh, tripMinimum.value)) : null;
  const backupOK = Number.isFinite(minimumAh) && (config.batteryAh >= minimumAh ||
    config.batteryAh * usableWhPerAh + 1e-7 >= backupDemand(config, profile, config.batteryAh, state.autonomyDays));
  const nominalVoltage = formatValue(config.nominalVoltage);
  const reserve = formatValue(trip.reservePct, 2);
  const tripLength = state.trip.days === 1 ? '1 day' : `${state.trip.days} days`;
  const systemVoltage = config.nominalVoltage === CHEMISTRY[state.chemistry].nominal * state.voltage / 12
    ? state.voltage : nominalVoltage;
  const avg = key => sumDays(trip, key) / schedule.length;
  const balance = (trip.storedWh - trip.startWh) / schedule.length;
  const warnings = [];
  const faults = [];
  if (usingExample && !renogyCompatible()) faults.push('The 12 V Renogy example does not match this battery setup. Choose a compatible DC-DC charger in While driving.');
  if (usingExample && (drivingOnly ? drivePreview.charger : state.alternator).outputAmps > config.maxChargeAmps) faults.push('The Renogy setting exceeds your battery charge limit. Select a lower current in the driving preview.');
  const inverterWatts = selected.inverterWatts.value;
  const inverterPeak = Math.max(inverterWatts, config.inverterSurgeWatts ?? 0);
  if (inverterWatts === 0 && (profile.acEnergyWh > 0 || config.inverterOnHours > 0)) {
    faults.push('Scheduled AC use or inverter on-time needs an inverter.');
  } else if (inverterWatts < profile.continuousAcWatts) {
    faults.push(`Scheduled AC running load (${Math.ceil(profile.continuousAcWatts)} W) exceeds the inverter’s ${inverterWatts} W continuous rating.`);
  } else if (inverterPeak < profile.peakAcWatts) {
    faults.push(`Scheduled AC startup peak (${Math.ceil(profile.peakAcWatts)} W) exceeds the inverter’s ${inverterPeak} W modeled surge rating.`);
  }
  if (!trip.dischargeAllowed) {
    faults.push(`Battery at ${config.batteryTempF}°F is outside the ${config.dischargeMinTempF}–${config.dischargeMaxTempF}°F discharge range. Battery output is off.`);
  } else if (currents.running > config.maxDischargeAmps + 1e-7) {
    faults.push(`At ${formatTripTime(currents.hour)}, running appliances need ${formatValue(currents.running, 1)} A at ${nominalVoltage} V after concurrent generation. The battery limit is ${config.maxDischargeAmps} A. Reduce simultaneous loads or check your current limits. The chart averages cycling loads.`);
  }
  const surgeAmps = config.batterySurgeAmps ?? config.maxDischargeAmps;
  if (currents.peak > surgeAmps + 1e-7 && currents.peak > currents.running) {
    faults.push(`Coincident startup demand reaches ${formatValue(currents.peak, 1)} A, above the ${surgeAmps} A battery surge limit. Check the pack rating.`);
  }
  if (currents.peak > config.maxDischargeAmps || profile.peakAcWatts > inverterWatts) {
    if (config.startupSeconds != null && config.surgeRatingSeconds != null) {
      if (config.startupSeconds > config.surgeRatingSeconds) faults.push('Startup lasts longer than the entered surge rating.');
    } else if (!faults.length) warnings.push('Surge duration is unverified. Enter startup and surge rating seconds in Inverter & DC conversion.');
  }
  if (noChargeCurrentLimited && !faults.length) warnings.push('The backup plan cannot run all loads on battery alone. Check continuous current and startup ratings.');
  const peakAmps = profile.peakBatteryWatts / (config.nominalVoltage * 0.9);
  if (peakAmps > config.maxDischargeAmps && !faults.length) {
    warnings.push(`Without charging, simultaneous peaks at 90% of nominal voltage could draw ${Math.ceil(peakAmps)} A. Check the continuous and surge ratings.`);
  }
  if (config.chemistry === 'nmc' && !config.nmcVerified) faults.push('Verify the NMC pack voltages and temperature limits under Battery & charging details before sizing.');
  if (config.vehicleMaxWatts != null && config.alternatorWatts > config.vehicleMaxWatts * config.alternatorEfficiency) {
    warnings.push(`Vehicle input limits DC-DC output to ${formatValue(config.vehicleMaxWatts * config.alternatorEfficiency, 1)} W.`);
  }
  if (config.solarWatts > 0 && config.solarChargerAmps === 0) faults.push('The selected panels need a solar charge controller.');
  if (schedule.some(day => day.driveHours > 0) && state.alternator.enabled && config.alternatorWatts === 0) warnings.push('Driving is scheduled with zero DC-DC output.');
  if (schedule.some(day => day.shoreHours > 0) && config.shoreAmps === 0) warnings.push('Shore charging is scheduled with zero charger output.');
  if (!trip.chargeAllowed) {
    const sourceAction = config.powerLoadsDuringLockout ? 'Charging sources can still power appliances directly.' : 'Charging sources are off during the lockout.';
    if (state.chemistry !== 'agm' && config.chargeMaxTempF != null && config.chargeCutoffF > config.chargeMaxTempF) {
      warnings.push(`The minimum battery charge temperature exceeds the maximum. ${sourceAction}`);
    } else {
      const cutoff = config.chargeMaxTempF != null && config.batteryTempF > config.chargeMaxTempF
        ? `above the ${config.chargeMaxTempF}°F maximum` : `below the ${config.chargeCutoffF}°F minimum`;
      warnings.push(`Battery temperature (${config.batteryTempF}°F) is ${cutoff} for charging. ${sourceAction}`);
    }
  }
  if (trip.capacityWh === 0) warnings.push('Battery capacity is zero at the entered temperature. Only concurrent charging sources can serve loads.');
  if (config.solarWatts > config.roofSolarMax) warnings.push(`Selected solar exceeds your ${config.roofSolarMax} W space limit.`);
  if (config.solarWatts > 0 && config.daylightHours === 0) warnings.push('The selected daylight duration is zero, so solar produces no energy.');
  if (avg('panelClippedWh') > 0.01) warnings.push(`The daylight window and peak sun-hours would put the solar curve above its derated panel output. The panel limit removes ${formatEnergy(avg('panelClippedWh'))}/day on average.`);
  if (config.solarChargerAmps > 0 && avg('controllerClippedWh') > 0.01) warnings.push(`The MPPT output limit removes ${formatEnergy(avg('controllerClippedWh'))}/day on average under this schedule.`);
  const suggestion = faults.length || !profile.dailyWh ? null : suggestSetup(config, selected, profile, schedule, trip, tripMinimum, minimumAh);
  if (suggestion?.battery.exceeds) warnings.push(`The required bank exceeds listed tiers. Use at least ${suggestion.battery.value} Ah for both energy targets.`);
  if (inverterSize.exceeds) warnings.push(`Suggested inverter rating exceeds listed tiers: ${inverterSize.value} W continuous for the entered surge rating and sizing margin.`);
  if (controllerSize.exceeds) warnings.push(`MPPT sizing with 25% headroom exceeds listed tiers: ${controllerSize.value} A.`);
  if (config.nominalVoltage >= 20 && DEVICE_LIBRARY.some(device => state.loads[device.id].enabled && state.loads[device.id].powerPath === 'dc')) warnings.push('Match direct DC appliances to your bank voltage. Choose USB / DC converter for devices that need a voltage converter.');
  if (state.chemistry === 'agm') warnings.push(`AGM rate adjustment uses C20 and exponent ${config.peukertExponent}. Estimated discharge loss over this trip is ${formatEnergy(trip.rateLossWh)}.`);
  const solarFallback = config.solarWatts > 0 && state.solarPrecision.enabled && !sun.usingPvWatts;
  const fridgeFallback = state.fridgePrecision.enabled && state.loads.fridge.enabled &&
    state.loads.fridge.measuredWh == null && fridgeClimateStatus !== 'ready';

  const dailyUse = dailyEnergy(profile.dailyWh);
  byId('dailyUseBig').textContent = dailyUse;
  byId('navDailyUse').textContent = dailyUse.replace('/day', '');
  byId('testedBattery').textContent = `Testing ${formatValue(config.batteryAh)} Ah · ${systemVoltage} V`;
  byId('capacityHelp').textContent = `Amp-hours (Ah) tell you how much charge the battery holds. Starting at ${formatValue(config.startSocPct)}%, you have ${formatEnergy(trip.capacityWh * usableFraction)} to use before reaching ${reserve}%.`;
  byId('reserveHelp').textContent = `The dashed line marks the ${reserve}% you want left for unexpected needs. ${trip.reservePct > config.reservePct
    ? 'Your battery type raises the minimum above the value you entered.'
    : 'If charge dips below it, you’re using your reserve.'}`;
  byId('dailyUseAh').textContent = `${(profile.dailyWh / config.nominalVoltage).toFixed(1)} Ah/day at ${nominalVoltage} V nominal`;
  byId('dailyRecharge').textContent = `${formatEnergy(avg('solarWh') + avg('alternatorWh') + avg('shoreWh'))}/day`;
  byId('netFromBattery').textContent = `${balance >= 1e-7 ? '+' : ''}${formatEnergy(balance)}/day`;
  byId('sizeMath').textContent = minimumBank && !faults.length
    ? `Both estimates use your ${config.startSocPct}% starting charge and ${reserve}% reserve. The larger requirement is ${Math.max(minimumAh, tripMinimum.value)} Ah. ` +
      (minimumBank.exceeds ? 'That exceeds the listed sizes.' : `The smallest listed battery that covers it is ${minimumBank.value} Ah.`)
    : '';
  byId('autonomyTarget').textContent = state.autonomyDays === 1 ? '· 1 day' : `· ${formatValue(state.autonomyDays)} days`;
  const solarSource = !config.solarWatts ? 'off' : sun.usingPvWatts ? 'historical irradiation' : 'manual peak sun-hours';
  const fridgeSource = !state.loads.fridge.enabled ? 'off' : state.loads.fridge.measuredWh != null ? 'measured energy'
    : fridgeFallback ? 'climate estimate or manual temperature' : fridgeClimateStatus === 'ready' ? 'historical outdoor temperatures' : 'manual ambient';
  byId('dataQuality').textContent = `Solar: ${solarSource}${solarFallback ? ' (historical data pending or unavailable)' : ''} · Fridge: ${fridgeSource} · Battery: ${config.batteryTempCapacityPct == null ? 'estimated ' + state.chemistry.toUpperCase() + ' curve' : 'entered temperature capacity'}`;
  const fallback = solarFallback || fridgeFallback;
  byId('dataQuality').classList.toggle('is-fallback', fallback);
  byId('sourceNote').textContent = byId('dataQuality').textContent;
  byId('dataQuality').hidden = !fallback;
  byId('chargeEfficiencyPct').placeholder = `${STORAGE_EFFICIENCY_PCT[state.chemistry]}% planning default`;
  const effectivePct = formatValue(trip.chargeEfficiency * 100, 2);
  byId('chargeEfficiencyNote').textContent = trip.chargeEfficiency < config.chargeEfficiency
    ? `We cap charging efficiency at ${effectivePct}% (${nominalVoltage} V ÷ ${formatValue(config.chargeVoltage)} V) so the battery never gains more amp-hours than it receives.`
    : `The forecast uses ${effectivePct}% charging efficiency. Each amp-hour delivered can add at most one amp-hour to the battery.`;
  const noChargeReason = !canDischarge(config) ? 'Battery discharge is locked out.'
    : noChargeCurrentLimited ? 'The battery alone cannot cover the scheduled running or startup demand.'
    : usableFraction <= 0 ? 'Starting charge must exceed the reserve.' : 'Check usable capacity or a requirement over 20,000 Ah.';
  byId('recNoChargeAh').textContent = Number.isFinite(minimumAh) ? `${minimumAh} Ah` : 'No feasible bank';
  byId('recNoChargeWh').textContent = Number.isFinite(minimumAh)
    ? `${formatEnergy(minimumAh * config.nominalVoltage)} nominal · starts at ${config.startSocPct}%`
    : noChargeReason;
  byId('recRechargeAh').textContent = faults.length ? 'Check equipment' : tripMinimum.possible ? `${tripMinimum.value} Ah` : 'No feasible bank';
  byId('recRechargeWh').textContent = faults.length ? 'Resolve equipment conflicts before sizing for the trip.' : tripMinimum.possible
    ? `${formatEnergy(tripMinimum.value * config.nominalVoltage)} nominal · keeps ${reserve}% reserve`
    : `No bank up to ${MAX_BANK_AH.toLocaleString()} Ah meets this schedule and its limits.`;
  const reserveWhAtDeparture = trip.capacityWh * usableFraction;
  const runtime = backupRuntime(config, profile, trip.capacityWh, reserveWhAtDeparture);
  byId('runtimeNoCharge').textContent = config.startSocPct < trip.reservePct ? 'At trip start'
    : noChargeCurrentLimited ? 'Discharge limit reached'
    : !trip.dischargeAllowed ? 'Discharge locked out' : formatRuntime(runtime);
  byId('runtimeWithRecharge').textContent = trip.firstReserveHour == null ? `Not within ${tripLength}` : formatTripTime(trip.firstReserveHour);
  byId('runwayText').textContent = `Available above reserve at departure: ${formatEnergy(reserveWhAtDeparture)}. Per day on average: ${formatEnergy(avg('directWh'))} to loads directly, ${formatEnergy(avg('acceptedWh'))} stored, ${formatEnergy(avg('curtailedWh'))} unused, and ${formatEnergy(trip.chargeLossWh / schedule.length)} lost to battery charging.`;
  const verdict = byId('tripVerdict');
  if (faults.length) {
    verdict.textContent = 'Equipment needs attention';
    byId('tripAdvice').textContent = `${faults[0]}${inverterWatts < profile.continuousAcWatts || inverterPeak < profile.peakAcWatts ? ' The energy chart assumes the scheduled AC draw can run.' : ''}`;
  } else if (trip.hasUnservedLoad) {
    verdict.textContent = 'Some appliances go unpowered';
    const limited = sumDays(trip, 'currentLimitedWh');
    byId('tripAdvice').textContent = limited > 0
      ? `The battery’s output limit leaves ${formatEnergy(limited)} unmet. Try running high-power appliances at different times.`
      : `Your battery runs out on day ${trip.daily.find(day => day.depletedWh > 0).day}. Try using less power or charging earlier.`;
  } else if (trip.passes && trip.capacityWh > 0) {
    verdict.textContent = profile.dailyWh ? `You have power for ${tripLength}` : 'No daily power use yet';
    const above = trip.minimumSocPct > trip.reservePct + .05 ? 'above' : 'at or above';
    byId('tripAdvice').textContent = !profile.dailyWh ? 'Turn on an appliance to see how it changes your battery needs.'
      : !backupOK ? `You stay ${above} ${reserve}% on this trip, but fall short of your ${formatValue(state.autonomyDays)}-day goal without charging.`
      : `Your charge stays ${above} the ${reserve}% you set aside for unexpected needs.`;
  } else {
    verdict.textContent = !trip.capacityWh ? 'No usable battery capacity' : 'Your charge falls below reserve';
    byId('tripAdvice').textContent = tripMinimum.possible
      ? `This schedule needs at least ${tripMinimum.value} Ah at ${nominalVoltage} V to keep the reserve.`
      : 'Check starting charge, temperature, charging schedule, and battery-current limits.';
  }
  const tripOK = trip.passes && trip.capacityWh > 0 && !faults.length;
  verdict.closest('.trip-result').classList.toggle('trip-fails', !tripOK);
  const target = formatValue(state.autonomyDays);
  const currentChargers = Boolean(minimumBank && !faults.length);
  const size = currentChargers ? minimumBank.value : suggestion?.battery.value;
  const sizeLabel = size ? `${size.toLocaleString('en-US')} Ah at ${systemVoltage} V` : '';
  byId('navSizeLabel').textContent = currentChargers || !size ? 'Suggested battery' : 'With upgrades';
  byId('navBattery').textContent = sizeLabel || (profile.dailyWh ? 'Check setup' : '—');
  byId('sizeAnswer').textContent = currentChargers ? `Suggested battery · ${sizeLabel}`
    : size ? `With charger changes · ${sizeLabel}`
    : profile.dailyWh ? 'Check your setup before sizing' : 'Add your appliances to get a size';
  let sizingReason;
  if (!profile.dailyWh) {
    sizingReason = 'Daily use determines how much energy you need to store.';
  } else if (currentChargers) {
    const driver = minimumAh > tripMinimum.value
      ? `Your ${target}-day backup goal needs more capacity than the trip itself.`
      : `This size covers the trip with your chargers and meets your ${target}-day backup goal.`;
    sizingReason = `${driver} Without charging, your ${formatValue(config.batteryAh)} Ah battery reaches reserve in ${friendlyDuration(runtime)}.`;
  } else if (size) {
    sizingReason = 'This size needs changes to your charging setup. Open the details to compare.';
  } else if (config.startSocPct <= trip.reservePct) {
    sizingReason = 'Increase the starting charge in Trip. A larger battery alone can’t raise the starting percentage.';
  } else if (faults.length || noChargeCurrentLimited || !trip.dischargeAllowed) {
    sizingReason = 'Check the equipment limits below before choosing a battery.';
  } else {
    sizingReason = 'Try reducing daily use or changing your charging schedule. No tested size covers the trip and backup goal.';
  }
  byId('goalStatus').textContent = sizingReason;
  showNavWarning(trip.firstReserveHour != null ? `Below ${reserve}% reserve`
    : faults.length ? 'Check equipment'
    : !tripOK ? 'Check trip'
    : !backupOK ? 'Backup shortfall' : '');
  const display = [
    ['batteryAh', 'Battery', `${selected.batteryAh.value} Ah @ ${nominalVoltage} V`, `${formatEnergy(trip.nominalWh)} nominal. ${formatEnergy(trip.capacityWh)} after temperature and health adjustments.`],
    ['solarWatts', 'Solar', config.solarWatts ? `${config.solarWatts} W` : 'No solar panels', `${formatValue(sun.adjustedHours)} peak sun-hours before each day’s weather percentage.`],
    ['solarChargerAmps', 'SolarCharger', config.solarChargerAmps ? `${config.solarChargerAmps} A MPPT` : 'No MPPT', `Modeled output limit ${formatValue(config.solarChargerAmps * config.chargeVoltage)} W at ${formatValue(config.chargeVoltage)} V. Confirm panel input voltage and current separately.`],
    ['alternatorWatts', 'Alternator', config.alternatorWatts ? `${formatValue(config.alternatorWatts)} W DC-DC` : 'No DC-DC', `Up to ${formatValue(config.alternatorWatts / config.chargeVoltage, 2)} A at ${formatValue(config.chargeVoltage)} V. This needs about ${Math.ceil(config.alternatorWatts / config.alternatorEfficiency)} W from the vehicle.`],
    ['shoreAmps', 'Shore', config.shoreAmps ? `${config.shoreAmps} A DC charger` : 'No shore charger', `Up to ${formatValue(config.shoreAmps * config.chargeVoltage)} W at the battery bus during scheduled shore time.`],
    ['inverterWatts', 'Inverter', inverterWatts ? `${inverterWatts} W continuous` : 'No inverter', `Scheduled AC demand: ${Math.ceil(profile.continuousAcWatts)} W running, ${Math.ceil(profile.peakAcWatts)} W with coincident startup peaks.`]
  ];
  for (const [key, suffix, value, note] of display) {
    byId(`component${suffix}`).textContent = value;
    byId(`component${suffix}Note`).textContent = note;
    const pill = byId(`component${suffix}Mode`);
    pill.textContent = selected[key].manual ? 'Override' : ['batteryAh','solarWatts','alternatorWatts','shoreAmps'].includes(key) ? 'Input' : 'Sized';
    pill.classList.toggle('manual', selected[key].manual);
  }
  renderComparison({suggestion, minimumBank, config, selected, schedule, profile, trip, faults, drivingOnly});
  const warningBox = byId('systemWarnings');
  warningBox.classList.toggle('hidden', warnings.length + faults.length === 0);
  warningBox.innerHTML = [...faults, ...warnings].map(message => `<p class="system-warning">${escapeHtml(message)}</p>`).join('');
  renderChart(trip);
  lastPlan = { ...plan, drivingOnly, tripMinimum, minimumBank, suggestion, faults, minimumAh, backupOK };
  refreshInspection();
}

function wirePlannerView() {
  const results = byId('results');
  byId('resultDetails').addEventListener('toggle', event => {
    event.target.querySelector('summary').textContent = event.target.open ? 'Hide details' : 'Show details';
  });
  const desktop = window.matchMedia('screen and (min-width: 861px)');
  const chart = byId('batteryChart');
  let narrow;
  new ResizeObserver(() => {
    if (!lastPlan || narrow === (chart.clientWidth < 380)) return;
    narrow = chart.clientWidth < 380;
    renderChart(lastPlan.trip);
    refreshInspection();
  }).observe(chart);
  const disclosures = [byId('resultDetails'), byId('equipment')];
  for (const details of [...disclosures, byId('inspectChart')]) {
    details.addEventListener('toggle', () => {
      if (!details.open || !desktop.matches) return;
      // Reveal new content inside the sticky panel without moving the input column.
      const bounds = details.getBoundingClientRect();
      const bottom = Math.min(results.getBoundingClientRect().bottom, window.innerHeight);
      const reveal = Math.min(bounds.height, 260);
      results.scrollTop += Math.max(0, bounds.top + reveal - bottom);
    });
  }
  let expanded;
  window.addEventListener('beforeprint', () => {
    expanded = disclosures.map(d => d.open);
    disclosures.forEach(d => { d.open = true; });
  });
  window.addEventListener('afterprint', () => {
    if (expanded) disclosures.forEach((d, i) => { d.open = expanded[i]; });
  });
}

async function init() {
  window.addEventListener('pagehide', () => {
    clearTimeout(savedPlanTimer);
    if (!initializing) savePlan();
  });
  initStateFromLibrary();
  buildLoadCards();
  buildManualSelectOptions();
  setComponentModeUi = wireComponentModeToggle();
  wireMapModal();
  wireSolarPrecisionControls();

  setSolarToggleUi = wireBooleanToggle("solarToggle", state.solar.enabled, (value) => {
    state.solar.enabled = value;
    refreshRechargeVisibility();
  });

  setAlternatorToggleUi = wireBooleanToggle("alternatorToggle", state.alternator.enabled, (value) => {
    state.alternator.enabled = value;
    refreshRechargeVisibility();
  });

  setExposureUi = wireChoiceToggle("exposureToggle", "data-exposure", state.solar.exposure, (value) => {
    state.solar.exposure = value;
  });

  uiSetters.solarWatts = wireRange("solarWatts", "solarWattsValue", (v) => `${formatValue(v)} W`, (value) => {
    state.solar.watts = value;
  });

  uiSetters.solarEfficiency = wireRange(
    "solarEfficiency",
    "solarEfficiencyValue",
    (v) => `${formatValue(v)}%`,
    (value) => {
      state.solar.efficiencyPct = value;
      state.assumptions.panelSystemEfficiencyPct = value;
    }
  );

  wireChargerControls();
  wireDriveGuide();

  uiSetters.driveHoursDay = wireRange(
    "driveHoursDay",
    "driveHoursDayValue",
    (v) => `${formatValue(v)} hr`,
    (value) => {
      resetScenario();
      state.alternator.driveHoursDay = value;
      state.trip.schedule.slice(0, state.trip.days).forEach(day => { day.driveHours = value; });
      byId('tripSchedule').querySelectorAll('[data-day-key="driveHours"]').forEach(input => {
        input.value = String(value);
      });
    }
  );
  addRangeUnit('driveHoursDay', 'h');

  uiSetters.autonomyDays = wireRange(
    "autonomyDays",
    "autonomyDaysValue",
    (v) => `${formatValue(v)} days`,
    (value) => {
      state.autonomyDays = value;
    }
  );

  uiSetters.installedAh = wireRange("installedAh", "installedAhValue", (v) => `${formatValue(v)} Ah`, (value) => {
    state.installedAh = value;
  });

  byId("chemistry").addEventListener("change", (event) => {
    setBatteryDefaults(event.target.value, state.voltage);
    renderTripControls();
    calculate();
  });

  byId("batteryVoltage").addEventListener("change", (event) => {
    setBatteryDefaults(state.chemistry, Number(event.target.value));
    renderTripControls();
    calculate();
  });

  byId("syncInstalled").addEventListener("click", () => {
    const recommendation = lastPlan?.minimumBank?.value;
    if (!recommendation || recommendation > MAX_BANK_AH || invalidField || lastPlan.faults.length) return;
    rememberPlan();
    setPlannedComponent('batteryAh', recommendation);
    buildManualSelectOptions();
    calculate();
    showUndo();
  });

  byId("downloadSettings").addEventListener("click", downloadSettingsFile);

  byId("uploadSettings").addEventListener("change", async (event) => {
    const [file] = event.target.files || [];
    if (!file) {
      return;
    }

    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      validateSettings(payload);
      // A file picker can return focus to a number field. Rendering normally
      // protects an active edit, but a file must replace that value too.
      byId('importPlan').focus({ preventScroll: true });
      rememberPlan();
      resetScenario();
      applySettingsFromPayload(payload);
      showUndo();
      byId("settingsStatus").textContent = `Imported settings from ${file.name}.`;
    } catch (error) {
      byId("settingsStatus").textContent = `Import failed: ${error.message}`;
    } finally {
      event.target.value = "";
    }
  });

  wirePresetButtons();
  wirePlanningControls();
  wirePlannerView();
  refreshAssumptionUi();
  refreshRechargeVisibility();
  setComponentModeUi(state.componentMode);
  applyPreset("weekender");
  await loadInitialPlan();
  initializing = false;
  calculate();
  if (location.hash === '#driveGuide') {
    byId('driveGuide').open = true;
    byId('driveGuide').scrollIntoView();
  }
}

document.addEventListener("DOMContentLoaded", init);
