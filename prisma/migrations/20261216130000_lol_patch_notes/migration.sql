-- CreateTable
CREATE TABLE "LolPatchNotes" (
    "patch" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "champions" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LolPatchNotes_pkey" PRIMARY KEY ("patch")
);
