-- CreateEnum
CREATE TYPE "BatchItemStatus" AS ENUM ('PENDING', 'PREPARING', 'CREATED', 'FAILED');

-- AlterTable
ALTER TABLE "listings" ADD COLUMN     "batch_id" TEXT;

-- CreateTable
CREATE TABLE "listing_batches" (
    "id" TEXT NOT NULL,
    "template_id" TEXT,
    "template_name" TEXT NOT NULL,
    "store_ids" TEXT[],
    "status" "ProductPublishStatus" NOT NULL,
    "description_source" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "listing_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "listing_batch_items" (
    "id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "idea_store_id" INTEGER NOT NULL,
    "idea_product_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "image" TEXT,
    "status" "BatchItemStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "listing_id" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "listing_batch_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "listing_batches_created_by_id_created_at_idx" ON "listing_batches"("created_by_id", "created_at");

-- CreateIndex
CREATE INDEX "listing_batch_items_status_created_at_idx" ON "listing_batch_items"("status", "created_at");

-- CreateIndex
CREATE INDEX "listing_batch_items_batch_id_position_idx" ON "listing_batch_items"("batch_id", "position");

-- CreateIndex
CREATE INDEX "listings_batch_id_idx" ON "listings"("batch_id");

-- AddForeignKey
ALTER TABLE "listings" ADD CONSTRAINT "listings_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "listing_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_batches" ADD CONSTRAINT "listing_batches_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "listing_batch_items" ADD CONSTRAINT "listing_batch_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "listing_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
