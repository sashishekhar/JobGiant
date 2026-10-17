-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "emailPattern" TEXT,
ADD COLUMN     "peopleCheckedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Outreach" ADD COLUMN     "gmailMessageId" TEXT,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'initial',
ADD COLUMN     "needsReview" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "toEmail" TEXT NOT NULL,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "status" SET DEFAULT 'drafted';

-- CreateIndex
CREATE INDEX "Outreach_status_idx" ON "Outreach"("status");

