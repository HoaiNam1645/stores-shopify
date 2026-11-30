-- AlterTable
ALTER TABLE "listing_targets" ADD COLUMN     "shop_status" TEXT,
ADD COLUMN     "shop_synced_at" TIMESTAMP(3),
ADD COLUMN     "shop_title" TEXT;

-- CreateIndex
CREATE INDEX "listing_targets_store_id_shop_synced_at_idx" ON "listing_targets"("store_id", "shop_synced_at");
