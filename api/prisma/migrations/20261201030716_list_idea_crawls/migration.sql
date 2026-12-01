-- CreateTable
CREATE TABLE "list_idea_crawls" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "shop_id" TEXT,
    "total" INTEGER NOT NULL DEFAULT 0,
    "count" INTEGER NOT NULL DEFAULT 0,
    "with_reviews" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "crawled_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "list_idea_crawls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "list_idea_crawl_items" (
    "crawl_id" TEXT NOT NULL,
    "listing_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "list_idea_crawl_items_pkey" PRIMARY KEY ("crawl_id","listing_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "list_idea_crawls_key_key" ON "list_idea_crawls"("key");

-- CreateIndex
CREATE INDEX "list_idea_crawls_crawled_at_idx" ON "list_idea_crawls"("crawled_at");

-- CreateIndex
CREATE INDEX "list_idea_crawl_items_listing_id_idx" ON "list_idea_crawl_items"("listing_id");

-- AddForeignKey
ALTER TABLE "list_idea_crawls" ADD CONSTRAINT "list_idea_crawls_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "list_idea_crawl_items" ADD CONSTRAINT "list_idea_crawl_items_crawl_id_fkey" FOREIGN KEY ("crawl_id") REFERENCES "list_idea_crawls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "list_idea_crawl_items" ADD CONSTRAINT "list_idea_crawl_items_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "list_idea_products"("listing_id") ON DELETE CASCADE ON UPDATE CASCADE;
