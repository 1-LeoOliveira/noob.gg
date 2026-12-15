-- CreateTable
CREATE TABLE "LolAccount" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "riotIdKey" TEXT NOT NULL,
    "gameName" TEXT NOT NULL,
    "tagLine" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'br1',
    "puuid" TEXT,
    "summonerLevel" INTEGER,
    "profileIconId" INTEGER,
    "ranks" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "refreshRequested" BOOLEAN NOT NULL DEFAULT false,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LolAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LolMatch" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "queueId" INTEGER NOT NULL,
    "gameMode" TEXT NOT NULL,
    "gameVersion" TEXT NOT NULL,
    "gameStartAt" TIMESTAMP(3) NOT NULL,
    "durationSeconds" INTEGER NOT NULL,
    "isRemake" BOOLEAN NOT NULL DEFAULT false,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LolMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LolParticipant" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "puuid" TEXT NOT NULL,
    "gameName" TEXT,
    "tagLine" TEXT,
    "teamId" INTEGER NOT NULL,
    "position" TEXT,
    "championId" INTEGER NOT NULL,
    "championName" TEXT NOT NULL,
    "champLevel" INTEGER NOT NULL,
    "win" BOOLEAN NOT NULL,
    "kills" INTEGER NOT NULL,
    "deaths" INTEGER NOT NULL,
    "assists" INTEGER NOT NULL,
    "cs" INTEGER NOT NULL,
    "gold" INTEGER NOT NULL,
    "damageToChampions" INTEGER NOT NULL,
    "visionScore" INTEGER NOT NULL,
    "items" INTEGER[],
    "summonerSpells" INTEGER[],
    "keystoneId" INTEGER,
    "primaryStyleId" INTEGER,
    "secondaryStyleId" INTEGER,
    "largestMultiKill" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "LolParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LolAccount_puuid_idx" ON "LolAccount"("puuid");

-- CreateIndex
CREATE UNIQUE INDEX "LolAccount_userId_riotIdKey_key" ON "LolAccount"("userId", "riotIdKey");

-- CreateIndex
CREATE INDEX "LolMatch_gameStartAt_idx" ON "LolMatch"("gameStartAt");

-- CreateIndex
CREATE INDEX "LolParticipant_puuid_idx" ON "LolParticipant"("puuid");

-- CreateIndex
CREATE UNIQUE INDEX "LolParticipant_matchId_puuid_key" ON "LolParticipant"("matchId", "puuid");

-- AddForeignKey
ALTER TABLE "LolAccount" ADD CONSTRAINT "LolAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LolParticipant" ADD CONSTRAINT "LolParticipant_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "LolMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

