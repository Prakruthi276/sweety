const prisma = require('../../lib/prisma');
const AppError = require('../../lib/AppError');
const { toDbDate, fromDbDate } = require('../../lib/dates');
const {
  SLOT_LABELS,
  MAX_PER_DAY,
  FASTING_SLOTS,
  THRESHOLDS,
  TREND_WINDOW,
  TREND_CONSECUTIVE,
  TREND_STD_DEV_LIMIT,
  ALERT_TYPES,
} = require('./readings.constants');
const embeddingsService = require('../embeddings/embeddings.service');
const { isFoodDescription } = require('./food.validator');

// ── DTO ──────────────────────────────────────────────────────────────────────

const toDto = (r) => ({
  id: r.id,
  date: fromDbDate(r.date),
  slot: r.slot,
  slotLabel: SLOT_LABELS[r.slot],
  value: r.value,
  foodNote: r.foodNote ?? null,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

// ── Helpers ──────────────────────────────────────────────────────────────────

const article = (label) => (/^[aeiou]/i.test(label) ? 'an' : 'a');

const duplicateError = (slot) => {
  const label = SLOT_LABELS[slot];
  return new AppError(409, `You already have ${article(label)} ${label} reading for this date.`);
};
const dayFullError = () => new AppError(409, `You can add only ${MAX_PER_DAY} readings per day.`);

// ── Danger zone check ────────────────────────────────────────────────────────
// Returns an array of alert objects for a single value + slot.
// Each alert: { type, message }

function checkDangerZone(value, slot) {
  const alerts = [];
  const isFasting = FASTING_SLOTS.has(slot);
  const t = THRESHOLDS;

  // Emergency lows/highs apply to all slots
  if (value <= t.SEVERE_LOW) {
    alerts.push({
      type: ALERT_TYPES.SEVERE_LOW,
      message: `⚠️ Severe hypoglycemia! Your glucose (${value} mg/dL) is critically low (≤${t.SEVERE_LOW}). Seek immediate medical attention.`,
    });
    return alerts; // most severe — no need to add more
  }

  if (value >= t.SEVERE_HIGH) {
    alerts.push({
      type: ALERT_TYPES.SEVERE_HIGH,
      message: `⚠️ Severe hyperglycemia! Your glucose (${value} mg/dL) is critically high (≥${t.SEVERE_HIGH}). Consult your doctor immediately.`,
    });
    return alerts;
  }

  if (isFasting) {
    if (value < t.LOW) {
      alerts.push({
        type: ALERT_TYPES.LOW,
        message: `Your fasting glucose (${value} mg/dL) is low (normal fasting: 70–99). Consider eating something and consulting your doctor.`,
      });
    } else if (value > t.FASTING_PREDIABETIC_MAX) {
      alerts.push({
        type: ALERT_TYPES.DIABETIC,
        message: `Your fasting glucose (${value} mg/dL) is in the diabetic range (≥126). Please consult your doctor.`,
      });
    } else if (value > t.FASTING_NORMAL_MAX) {
      alerts.push({
        type: ALERT_TYPES.PREDIABETIC,
        message: `Your fasting glucose (${value} mg/dL) is in the pre-diabetic range (100–125). Consider discussing this with your doctor.`,
      });
    }
  } else {
    if (value >= t.MEAL_PREDIABETIC_MAX) {
      alerts.push({
        type: ALERT_TYPES.DIABETIC,
        message: `Your post-meal glucose (${value} mg/dL) is in the diabetic range (≥200). Please consult your doctor.`,
      });
    } else if (value > t.MEAL_NORMAL_MAX) {
      alerts.push({
        type: ALERT_TYPES.PREDIABETIC,
        message: `Your post-meal glucose (${value} mg/dL) is slightly elevated (140–199). Watch your diet and consult your doctor if this continues.`,
      });
    }
  }

  return alerts;
}

// ── Trend detection ──────────────────────────────────────────────────────────
// Fetches the last TREND_WINDOW readings for the same slot (excluding the current one)
// and checks for rising/falling/unstable patterns.

async function checkTrend(userId, slot, currentValue, excludeId) {
  const alerts = [];

  const recent = await prisma.reading.findMany({
    where: { userId, slot, id: { not: excludeId } },
    orderBy: { date: 'desc' },
    take: TREND_WINDOW,
    select: { value: true },
  });

  if (recent.length < 2) return alerts;

  // Build chronological array including the current value at the end
  const values = [...recent.map((r) => r.value).reverse(), currentValue];

  // Check last TREND_CONSECUTIVE readings for a rising or falling run
  const tail = values.slice(-TREND_CONSECUTIVE);
  if (tail.length === TREND_CONSECUTIVE) {
    const allRising = tail.every((v, i) => i === 0 || v > tail[i - 1]);
    const allFalling = tail.every((v, i) => i === 0 || v < tail[i - 1]);

    if (allRising) {
      alerts.push({
        type: ALERT_TYPES.TREND_RISING,
        message: `📈 Your ${SLOT_LABELS[slot].toLowerCase()} readings have been rising for ${TREND_CONSECUTIVE} consecutive days. Consider reviewing your diet and consulting your doctor.`,
      });
    } else if (allFalling) {
      alerts.push({
        type: ALERT_TYPES.TREND_FALLING,
        message: `📉 Your ${SLOT_LABELS[slot].toLowerCase()} readings have been falling for ${TREND_CONSECUTIVE} consecutive days. Monitor closely for hypoglycemia risk.`,
      });
    }
  }

  // Check standard deviation over the full window for instability
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const stdDev = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
  if (stdDev > TREND_STD_DEV_LIMIT) {
    alerts.push({
      type: ALERT_TYPES.TREND_UNSTABLE,
      message: `⚡ Your ${SLOT_LABELS[slot].toLowerCase()} readings are quite variable (fluctuating by more than ${TREND_STD_DEV_LIMIT} mg/dL). Try to maintain consistent meal timings and portions.`,
    });
  }

  return alerts;
}

// ── CRUD ─────────────────────────────────────────────────────────────────────

async function create(userId, { date, slot, value, foodNote }) {
  // Validate food note with AI before anything else
  if (foodNote) {
    const valid = await isFoodDescription(foodNote);
    if (!valid) {
      throw new AppError(
        400,
        'Please describe what you actually ate (e.g. "rice and dal", "2 chapatis with sabzi"). Gibberish or random text is not accepted.'
      );
    }
  }

  const day = toDbDate(date);
  const count = await prisma.reading.count({ where: { userId, date: day } });
  if (count >= MAX_PER_DAY) throw dayFullError();

  let reading;
  try {
    reading = await prisma.reading.create({
      data: { userId, date: day, slot, value, foodNote: foodNote ?? null },
    });
  } catch (err) {
    if (err.code === 'P2002') throw duplicateError(slot);
    throw err;
  }

  // Fire-and-forget embedding
  embeddingsService.upsert(reading);

  // Collect alerts (danger zone + trend) — these never block the save
  const [dangerAlerts, trendAlerts] = await Promise.all([
    checkDangerZone(value, slot),
    checkTrend(userId, slot, value, reading.id),
  ]);
  const alerts = [...dangerAlerts, ...trendAlerts];

  return { reading: toDto(reading), alerts };
}

async function list(userId, { date, page, limit }) {
  const where = { userId, ...(date && { date: toDbDate(date) }) };
  const [rows, total] = await prisma.$transaction([
    prisma.reading.findMany({
      where,
      orderBy: [{ date: 'desc' }, { slot: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.reading.count({ where }),
  ]);
  return {
    data: rows.map(toDto),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

async function getOne(userId, id) {
  const reading = await prisma.reading.findFirst({ where: { id, userId } });
  if (!reading) throw new AppError(404, 'Reading not found');
  return toDto(reading);
}

async function update(userId, id, { date, slot, value, foodNote }) {
  // Validate food note with AI
  if (foodNote) {
    const valid = await isFoodDescription(foodNote);
    if (!valid) {
      throw new AppError(
        400,
        'Please describe what you actually ate (e.g. "rice and dal", "2 chapatis with sabzi"). Gibberish or random text is not accepted.'
      );
    }
  }

  const existing = await prisma.reading.findFirst({ where: { id, userId } });
  if (!existing) throw new AppError(404, 'Reading not found');

  const day = toDbDate(date);
  if (day.getTime() !== existing.date.getTime()) {
    const count = await prisma.reading.count({ where: { userId, date: day } });
    if (count >= MAX_PER_DAY) throw dayFullError();
  }

  let reading;
  try {
    reading = await prisma.reading.update({
      where: { id },
      data: { date: day, slot, value, foodNote: foodNote ?? null },
    });
  } catch (err) {
    if (err.code === 'P2002') throw duplicateError(slot);
    throw err;
  }

  // Fire-and-forget re-embed
  embeddingsService.upsert(reading);

  const [dangerAlerts, trendAlerts] = await Promise.all([
    checkDangerZone(value, slot),
    checkTrend(userId, slot, value, reading.id),
  ]);
  const alerts = [...dangerAlerts, ...trendAlerts];

  return { reading: toDto(reading), alerts };
}

async function remove(userId, id) {
  const { count } = await prisma.reading.deleteMany({ where: { id, userId } });
  if (count === 0) throw new AppError(404, 'Reading not found');
}

module.exports = { create, list, getOne, update, remove, toDto };
