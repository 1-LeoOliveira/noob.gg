-- AlterTable
ALTER TABLE "LolMatch" ADD COLUMN     "collected" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "LolParticipant" ADD COLUMN     "runes" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "shards" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- CreateTable
CREATE TABLE "LolCollectCursor" (
    "puuid" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LolCollectCursor_pkey" PRIMARY KEY ("puuid")
);
