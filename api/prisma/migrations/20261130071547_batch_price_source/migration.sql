-- AlterTable
ALTER TABLE "listing_batches" ADD COLUMN     "price_rule" JSONB,
ADD COLUMN     "price_source" TEXT NOT NULL DEFAULT 'TEMPLATE';
