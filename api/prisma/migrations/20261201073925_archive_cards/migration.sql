-- CreateTable
CREATE TABLE "archive_cards" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "list_name" TEXT,
    "url" TEXT,
    "labels" TEXT[],
    "cover_id" TEXT,
    "image_count" INTEGER NOT NULL DEFAULT 0,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "deleted_at" TIMESTAMP(3),
    "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "archive_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "archive_images" (
    "id" TEXT NOT NULL,
    "card_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "storage_key" TEXT NOT NULL,
    "thumb_key" TEXT,
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archive_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "archive_runs" (
    "id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "total_cards" INTEGER NOT NULL DEFAULT 0,
    "done_cards" INTEGER NOT NULL DEFAULT 0,
    "images" INTEGER NOT NULL DEFAULT 0,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "created_by_id" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "archive_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "archive_cards_prefix_deleted_at_idx" ON "archive_cards"("prefix", "deleted_at");

-- CreateIndex
CREATE INDEX "archive_cards_code_idx" ON "archive_cards"("code");

-- CreateIndex
CREATE INDEX "archive_images_card_id_position_idx" ON "archive_images"("card_id", "position");

-- AddForeignKey
ALTER TABLE "archive_images" ADD CONSTRAINT "archive_images_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "archive_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
