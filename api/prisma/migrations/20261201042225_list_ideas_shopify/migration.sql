-- AlterTable
ALTER TABLE "list_idea_crawls" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'market';

-- AlterTable
ALTER TABLE "list_idea_products" ADD COLUMN     "compare_at" DOUBLE PRECISION,
ADD COLUMN     "options" JSONB,
ADD COLUMN     "price_max" DOUBLE PRECISION,
ADD COLUMN     "product_type" TEXT,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'market',
ADD COLUMN     "variant_count" INTEGER,
ADD COLUMN     "variants" JSONB,
ADD COLUMN     "vendor" TEXT;

-- AlterTable
ALTER TABLE "list_idea_shops" ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'market';
