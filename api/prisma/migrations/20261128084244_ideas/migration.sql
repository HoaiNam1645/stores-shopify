-- CreateEnum
CREATE TYPE "IdeaSyncStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED');

-- CreateTable
CREATE TABLE "idea_stores" (
    "id" INTEGER NOT NULL,
    "store_name" TEXT,
    "shop_code" TEXT NOT NULL,
    "has_token" BOOLEAN NOT NULL,
    "product_count" INTEGER NOT NULL DEFAULT 0,
    "live_count" INTEGER NOT NULL DEFAULT 0,
    "sold_30d" INTEGER NOT NULL DEFAULT 0,
    "feline_synced_at" TIMESTAMP(3),
    "synced_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idea_stores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idea_products" (
    "store_id" INTEGER NOT NULL,
    "product_id" TEXT NOT NULL,
    "store_name" TEXT,
    "shop_code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "image" TEXT,
    "price_min" DOUBLE PRECISION,
    "price_max" DOUBLE PRECISION,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "sku_count" INTEGER NOT NULL DEFAULT 0,
    "sold_7d" INTEGER NOT NULL DEFAULT 0,
    "sold_30d" INTEGER NOT NULL DEFAULT 0,
    "orders_30d" INTEGER NOT NULL DEFAULT 0,
    "per_day" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "feline_synced_at" TIMESTAMP(3),
    "last_run_id" TEXT,
    "removed" BOOLEAN NOT NULL DEFAULT false,
    "detail" JSONB,
    "detail_synced_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "idea_products_pkey" PRIMARY KEY ("store_id","product_id")
);

-- CreateTable
CREATE TABLE "idea_sync_runs" (
    "id" TEXT NOT NULL,
    "status" "IdeaSyncStatus" NOT NULL DEFAULT 'RUNNING',
    "pages_done" INTEGER NOT NULL DEFAULT 0,
    "pages_total" INTEGER,
    "products" INTEGER NOT NULL DEFAULT 0,
    "stores" INTEGER NOT NULL DEFAULT 0,
    "removed" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "triggered_by_id" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "idea_sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idea_products_removed_sold_30d_idx" ON "idea_products"("removed", "sold_30d");

-- CreateIndex
CREATE INDEX "idea_products_store_id_idx" ON "idea_products"("store_id");

-- CreateIndex
CREATE INDEX "idea_sync_runs_started_at_idx" ON "idea_sync_runs"("started_at");
