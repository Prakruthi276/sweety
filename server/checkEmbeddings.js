const prisma = require('./src/lib/prisma');

async function main() {
  const count = await prisma.$queryRawUnsafe('SELECT COUNT(*)::int as count FROM "ReadingEmbedding"');
  console.log('Total embeddings:', count[0].count);

  const sample = await prisma.$queryRawUnsafe(
    'SELECT id, "readingId", "userId", content FROM "ReadingEmbedding" ORDER BY id LIMIT 3'
  );
  console.log('\nSample rows:');
  sample.forEach(r => console.log(`  id=${r.id} readingId=${r.readingId} userId=${r.userId} content="${r.content}"`));
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
