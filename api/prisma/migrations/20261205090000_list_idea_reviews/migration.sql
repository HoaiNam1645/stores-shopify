-- Đánh giá đầy đủ của sản phẩm List Ideas (cào một sản phẩm cụ thể)
ALTER TABLE "list_idea_products" ADD COLUMN "reviews_saved_at" TIMESTAMP(3);

CREATE TABLE "list_idea_reviews" (
    "id" TEXT NOT NULL,
    "listing_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "rating" INTEGER,
    "text" TEXT,
    "language" TEXT,
    "image" TEXT,
    "posted_at" TIMESTAMP(3),

    CONSTRAINT "list_idea_reviews_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "list_idea_reviews_listing_id_position_idx" ON "list_idea_reviews"("listing_id", "position");

ALTER TABLE "list_idea_reviews" ADD CONSTRAINT "list_idea_reviews_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "list_idea_products"("listing_id") ON DELETE CASCADE ON UPDATE CASCADE;
