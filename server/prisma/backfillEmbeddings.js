/**
 * One-time backfill script: embeds all readings that don't yet have a ReadingEmbedding row.
 * Run manually: node prisma/backfillEmbeddings.js
 *
 * Safe to re-run — skips readings that already have an embedding.
 * Processes in batches of 20 to stay within OpenAI rate limits.
 */

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const prisma = require('../src/lib/prisma');
const { upsertBatch } = require('../src/modules/embeddings/embeddings.service');

const BATCH_SIZE = 20;

async function main() {
  console.log('Starting embedding backfill...');

  // Find all readings that have no ReadingEmbedding row yet
  const readings = await prisma.reading.findMany({
    where: { readingEmbedding: null },
    orderBy: { id: 'asc' },
  });

  if (readings.length === 0) {
    console.log('Nothing to backfill — all readings already have embeddings.');
    return;
  }

  console.log(`Found ${readings.length} reading(s) without embeddings. Processing in batches of ${BATCH_SIZE}...`);

  let processed = 0;

  for (let i = 0; i < readings.length; i += BATCH_SIZE) {
    const batch = readings.slice(i, i + BATCH_SIZE);

    try {
      await upsertBatch(batch);
      processed += batch.length;
      console.log(`  ✓ ${processed}/${readings.length} embedded`);
    } catch (err) {
      console.error(`  ✗ Batch starting at index ${i} failed:`, err.message);
      // Continue with next batch rather than aborting the whole run
    }
  }

  console.log(`Backfill complete. ${processed}/${readings.length} readings embedded.`);
}

main()
  .catch((err) => {
    console.error('Backfill failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
