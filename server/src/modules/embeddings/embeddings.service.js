const openai = require('../../lib/openai');
const prisma = require('../../lib/prisma');
const env = require('../../config/env');
const { SLOT_LABELS } = require('../readings/readings.constants');
const { fromDbDate } = require('../../lib/dates');

/**
 * Convert a Reading row into a human-readable sentence.
 * e.g. "On 2026-12-10 (morning fasting), blood glucose was 112 mg/dL. Food eaten: rice and dal."
 */
function toChunk(reading) {
  const date = reading.date instanceof Date ? fromDbDate(reading.date) : reading.date;
  const slotLabel = SLOT_LABELS[reading.slot] ?? reading.slot;
  const base = `On ${date} (${slotLabel.toLowerCase()}), blood glucose was ${reading.value} mg/dL.`;
  return reading.foodNote
    ? `${base} Food eaten: ${reading.foodNote}.`
    : base;
}

/**
 * Embed a single text string using OpenAI text-embedding-3-small.
 * Returns the embedding as a Postgres-compatible vector string "[n1,n2,...]".
 */
async function embedText(text) {
  const response = await openai.embeddings.create({
    model: env.OPENAI_EMBEDDING_MODEL,
    input: text,
  });
  // Format as Postgres vector literal
  return `[${response.data[0].embedding.join(',')}]`;
}

/**
 * Embed multiple texts in one API call (batch).
 * Returns array of Postgres-compatible vector strings, same order as input.
 */
async function embedBatch(texts) {
  const response = await openai.embeddings.create({
    model: env.OPENAI_EMBEDDING_MODEL,
    input: texts,
  });
  // Sort by index to guarantee order matches input
  return response.data
    .sort((a, b) => a.index - b.index)
    .map((item) => `[${item.embedding.join(',')}]`);
}

/**
 * Upsert the embedding for a single reading.
 * Called after create/update in readings.service.js (fire-and-forget).
 */
async function upsert(reading) {
  try {
    const content = toChunk(reading);
    const embedding = await embedText(content);

    // Prisma doesn't support vector(1536) natively — use raw SQL for the upsert
    await prisma.$executeRaw`
      INSERT INTO "ReadingEmbedding" ("readingId", "userId", "content", "embedding", "createdAt")
      VALUES (
        ${reading.id},
        ${reading.userId},
        ${content},
        ${embedding}::vector,
        NOW()
      )
      ON CONFLICT ("readingId") DO UPDATE
        SET "content"   = EXCLUDED."content",
            "embedding" = EXCLUDED."embedding";
    `;
  } catch (err) {
    // Never block the calling service — log and swallow
    console.error(`[embeddings] Failed to upsert embedding for reading ${reading.id}:`, err.message);
  }
}

/**
 * Backfill embeddings for a batch of readings in one API call.
 * Used by the backfill script only.
 */
async function upsertBatch(readings) {
  const chunks = readings.map(toChunk);
  const embeddings = await embedBatch(chunks);

  for (let i = 0; i < readings.length; i++) {
    await prisma.$executeRaw`
      INSERT INTO "ReadingEmbedding" ("readingId", "userId", "content", "embedding", "createdAt")
      VALUES (
        ${readings[i].id},
        ${readings[i].userId},
        ${chunks[i]},
        ${embeddings[i]}::vector,
        NOW()
      )
      ON CONFLICT ("readingId") DO UPDATE
        SET "content"   = EXCLUDED."content",
            "embedding" = EXCLUDED."embedding";
    `;
  }
}

module.exports = { toChunk, upsert, upsertBatch };
