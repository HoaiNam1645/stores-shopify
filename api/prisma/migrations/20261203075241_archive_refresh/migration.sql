-- CreateTable
CREATE TABLE "archive_refreshes" (
    "id" TEXT NOT NULL,
    "card_id" TEXT NOT NULL,
    "source_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "year" INTEGER,
    "note" TEXT,
    "prompt" TEXT NOT NULL,
    "model" TEXT,
    "storage_key" TEXT,
    "thumb_key" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "bytes" INTEGER,
    "error" TEXT,
    "kept" BOOLEAN,
    "decided_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "archive_refreshes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "archive_refreshes_card_id_created_at_idx" ON "archive_refreshes"("card_id", "created_at");

-- CreateIndex
CREATE INDEX "archive_refreshes_status_created_at_idx" ON "archive_refreshes"("status", "created_at");

-- AddForeignKey
ALTER TABLE "archive_refreshes" ADD CONSTRAINT "archive_refreshes_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "archive_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
