-- AlterTable
ALTER TABLE "listing_targets" ADD COLUMN     "collections" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "stock" JSONB NOT NULL DEFAULT '{}';
