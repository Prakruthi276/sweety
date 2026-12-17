-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- CreateTable
CREATE TABLE "ReadingEmbedding" (
    "id" SERIAL NOT NULL,
    "readingId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "embedding" vector(1536) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReadingEmbedding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReadingEmbedding_readingId_key" ON "ReadingEmbedding"("readingId");

-- CreateIndex
CREATE INDEX "ReadingEmbedding_userId_idx" ON "ReadingEmbedding"("userId");

-- AddForeignKey
ALTER TABLE "ReadingEmbedding" ADD CONSTRAINT "ReadingEmbedding_readingId_fkey" FOREIGN KEY ("readingId") REFERENCES "Reading"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReadingEmbedding" ADD CONSTRAINT "ReadingEmbedding_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
