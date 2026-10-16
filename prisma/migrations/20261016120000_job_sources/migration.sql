-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "slug" TEXT NOT NULL;

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "locationRestrictions" TEXT[],
ADD COLUMN     "salaryRaw" TEXT,
ADD COLUMN     "tags" TEXT[],
ADD COLUMN     "workplaceType" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Company_slug_key" ON "Company"("slug");

