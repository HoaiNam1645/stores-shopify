-- CreateEnum
CREATE TYPE "KeywordLevel" AS ENUM ('BLOCK', 'WARN');

-- CreateTable
CREATE TABLE "banned_keywords" (
    "id" TEXT NOT NULL,
    "phrase" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "group" TEXT NOT NULL DEFAULT 'Khác',
    "level" "KeywordLevel" NOT NULL DEFAULT 'BLOCK',
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "banned_keywords_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "banned_keywords_normalized_key" ON "banned_keywords"("normalized");

-- AddForeignKey
ALTER TABLE "banned_keywords" ADD CONSTRAINT "banned_keywords_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
