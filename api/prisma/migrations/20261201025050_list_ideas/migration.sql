-- CreateTable
CREATE TABLE "list_idea_shops" (
    "shop_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT,
    "url" TEXT,
    "icon_url" TEXT,
    "currency" TEXT,
    "sold_count" INTEGER NOT NULL DEFAULT 0,
    "review_count" INTEGER NOT NULL DEFAULT 0,
    "review_average" DOUBLE PRECISION,
    "active_count" INTEGER NOT NULL DEFAULT 0,
    "opened_at" TIMESTAMP(3),
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "list_idea_shops_pkey" PRIMARY KEY ("shop_id")
);

-- CreateTable
CREATE TABLE "list_idea_products" (
    "listing_id" TEXT NOT NULL,
    "shop_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "url" TEXT,
    "price" DOUBLE PRECISION NOT NULL,
    "currency" TEXT NOT NULL,
    "image" TEXT,
    "images" JSONB NOT NULL DEFAULT '[]',
    "favorites" INTEGER NOT NULL DEFAULT 0,
    "tags" TEXT[],
    "has_variations" BOOLEAN NOT NULL DEFAULT false,
    "personalizable" BOOLEAN NOT NULL DEFAULT false,
    "listed_at" TIMESTAMP(3),
    "review_count" INTEGER,
    "reviews_30d" INTEGER,
    "detail_synced_at" TIMESTAMP(3),
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "list_idea_products_pkey" PRIMARY KEY ("listing_id")
);

-- CreateIndex
CREATE INDEX "list_idea_shops_name_idx" ON "list_idea_shops"("name");

-- CreateIndex
CREATE INDEX "list_idea_products_shop_id_idx" ON "list_idea_products"("shop_id");

-- AddForeignKey
ALTER TABLE "list_idea_products" ADD CONSTRAINT "list_idea_products_shop_id_fkey" FOREIGN KEY ("shop_id") REFERENCES "list_idea_shops"("shop_id") ON DELETE CASCADE ON UPDATE CASCADE;
