-- CreateTable
CREATE TABLE "LolLadder" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "queue" TEXT NOT NULL,
    "entries" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LolLadder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LolRiotName" (
    "puuid" TEXT NOT NULL,
    "gameName" TEXT NOT NULL,
    "tagLine" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LolRiotName_pkey" PRIMARY KEY ("puuid")
);
