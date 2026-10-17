-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "description" TEXT,
ADD COLUMN     "discoveredVia" TEXT,
ADD COLUMN     "hiringEmail" TEXT,
ADD COLUMN     "radarCheckedAt" TIMESTAMP(3),
ADD COLUMN     "radarNotes" JSONB,
ADD COLUMN     "website" TEXT;

-- CreateTable
CREATE TABLE "RadarItem" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RadarItem_pkey" PRIMARY KEY ("id")
);

