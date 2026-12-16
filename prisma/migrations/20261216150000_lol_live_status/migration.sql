-- CreateTable
CREATE TABLE "LolLiveStatus" (
    "puuid" TEXT NOT NULL,
    "gameId" TEXT,
    "gameStartAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LolLiveStatus_pkey" PRIMARY KEY ("puuid")
);
