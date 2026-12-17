const SLOT_LABELS = {
  MORNING_FASTING: 'Morning (fasting)',
  AFTER_BREAKFAST: 'After breakfast',
  AFTER_LUNCH: 'After lunch',
  AFTER_DINNER: 'After dinner',
};

// ── Danger zone thresholds (mg/dL) ─────────────────────────────────────────
// Fasting slots use fasting ranges; meal slots use post-meal ranges.
const FASTING_SLOTS = new Set(['MORNING_FASTING']);

const THRESHOLDS = {
  // Hypoglycemia
  SEVERE_LOW: 54,   // any slot — emergency
  LOW: 70,          // fasting only — too low

  // Fasting ranges
  FASTING_NORMAL_MAX: 99,
  FASTING_PREDIABETIC_MAX: 125,  // ≥ 126 = diabetic range

  // Post-meal ranges
  MEAL_NORMAL_MAX: 139,
  MEAL_PREDIABETIC_MAX: 199,     // ≥ 200 = diabetic range

  // Hyperglycemia
  SEVERE_HIGH: 300, // any slot — emergency
};

// ── Trend detection config ──────────────────────────────────────────────────
const TREND_WINDOW = 7;        // look at last N readings for the same slot
const TREND_CONSECUTIVE = 3;   // how many in a row to call a trend
const TREND_STD_DEV_LIMIT = 30; // std deviation threshold to flag "unstable"

// ── Alert types returned in API responses ──────────────────────────────────
const ALERT_TYPES = {
  SEVERE_LOW: 'SEVERE_LOW',
  LOW: 'LOW',
  PREDIABETIC: 'PREDIABETIC',
  DIABETIC: 'DIABETIC',
  SEVERE_HIGH: 'SEVERE_HIGH',
  TREND_RISING: 'TREND_RISING',
  TREND_FALLING: 'TREND_FALLING',
  TREND_UNSTABLE: 'TREND_UNSTABLE',
};

module.exports = {
  SLOT_LABELS,
  SLOTS: Object.keys(SLOT_LABELS),
  MAX_PER_DAY: 4,
  MIN_VALUE: 40,
  MAX_VALUE: 600,
  FASTING_SLOTS,
  THRESHOLDS,
  TREND_WINDOW,
  TREND_CONSECUTIVE,
  TREND_STD_DEV_LIMIT,
  ALERT_TYPES,
};
