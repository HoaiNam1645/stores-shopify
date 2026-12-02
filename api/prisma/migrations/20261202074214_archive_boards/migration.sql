-- AlterTable
ALTER TABLE "archive_cards" ADD COLUMN     "board_id" TEXT;

-- AlterTable
ALTER TABLE "archive_runs" ADD COLUMN     "board_id" TEXT;

-- CreateTable
CREATE TABLE "archive_boards" (
    "id" TEXT NOT NULL,
    "short_link" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "prefixes" TEXT[],
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archive_boards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "archive_boards_short_link_key" ON "archive_boards"("short_link");

-- CreateIndex
CREATE INDEX "archive_cards_board_id_idx" ON "archive_cards"("board_id");

-- AddForeignKey
ALTER TABLE "archive_cards" ADD CONSTRAINT "archive_cards_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "archive_boards"("id") ON DELETE SET NULL ON UPDATE CASCADE;
