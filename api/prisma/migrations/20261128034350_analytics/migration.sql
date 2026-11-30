-- AlterTable
ALTER TABLE "stores" ADD COLUMN     "analytics_error" TEXT,
ADD COLUMN     "analytics_from" DATE,
ADD COLUMN     "analytics_synced_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "analytics_daily" (
    "store_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "total_sales" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "orders" INTEGER NOT NULL DEFAULT 0,
    "gross_sales" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "discounts" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "returns" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "net_sales" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "shipping" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "taxes" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "orders_fulfilled" INTEGER NOT NULL DEFAULT 0,
    "sessions" INTEGER NOT NULL DEFAULT 0,
    "cart_sessions" INTEGER NOT NULL DEFAULT 0,
    "checkout_sessions" INTEGER NOT NULL DEFAULT 0,
    "completed_sessions" INTEGER NOT NULL DEFAULT 0,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_daily_pkey" PRIMARY KEY ("store_id","day")
);

-- CreateTable
CREATE TABLE "analytics_breakdowns" (
    "store_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "dimension" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "sales" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "orders" INTEGER NOT NULL DEFAULT 0,
    "units" INTEGER NOT NULL DEFAULT 0,
    "sessions" INTEGER NOT NULL DEFAULT 0,
    "completed" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "analytics_breakdowns_pkey" PRIMARY KEY ("store_id","day","dimension","key")
);

-- CreateTable
CREATE TABLE "fx_rates" (
    "day" DATE NOT NULL,
    "currency" TEXT NOT NULL,
    "usd" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "fx_rates_pkey" PRIMARY KEY ("day","currency")
);

-- CreateIndex
CREATE INDEX "analytics_breakdowns_store_id_dimension_day_idx" ON "analytics_breakdowns"("store_id", "dimension", "day");

-- AddForeignKey
ALTER TABLE "analytics_daily" ADD CONSTRAINT "analytics_daily_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_breakdowns" ADD CONSTRAINT "analytics_breakdowns_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;
