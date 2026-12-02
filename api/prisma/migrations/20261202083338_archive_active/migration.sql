-- AlterTable
ALTER TABLE "archive_cards" ADD COLUMN     "active_at" TIMESTAMP(3),
ADD COLUMN     "active_by_id" TEXT;

-- CreateIndex
CREATE INDEX "archive_cards_active_at_idx" ON "archive_cards"("active_at");
