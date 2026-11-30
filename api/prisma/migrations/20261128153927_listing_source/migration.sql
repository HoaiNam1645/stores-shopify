-- AlterTable
ALTER TABLE "listings" ADD COLUMN     "source_platform" TEXT,
ADD COLUMN     "source_product_id" TEXT,
ADD COLUMN     "source_store_id" INTEGER;

-- CreateIndex
CREATE INDEX "listings_source_store_id_source_product_id_idx" ON "listings"("source_store_id", "source_product_id");
