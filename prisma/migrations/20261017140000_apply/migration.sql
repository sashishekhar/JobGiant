-- AlterTable
ALTER TABLE "Application" ADD COLUMN     "applyUrl" TEXT,
ADD COLUMN     "ats" TEXT,
ADD COLUMN     "error" TEXT,
ADD COLUMN     "questions" JSONB,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'prepared',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "Answer" (
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Answer_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "Application_status_idx" ON "Application"("status");

