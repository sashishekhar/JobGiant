-- AlterTable
ALTER TABLE "Company" ADD COLUMN "referralCheckedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Job" ADD COLUMN "referralHoldUntil" TIMESTAMP(3),
ADD COLUMN "referredBy" TEXT;

-- AlterTable
ALTER TABLE "Outreach" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'hiring';
