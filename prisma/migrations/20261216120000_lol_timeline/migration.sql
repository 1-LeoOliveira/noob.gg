-- AlterTable
ALTER TABLE "LolMatch" ADD COLUMN     "timelineAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "LolParticipant" ADD COLUMN     "earlyPath" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "itemOrder" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "skillOrder" TEXT,
ADD COLUMN     "startItems" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- CreateIndex
CREATE INDEX "LolMatch_collected_timelineAt_idx" ON "LolMatch"("collected", "timelineAt");
