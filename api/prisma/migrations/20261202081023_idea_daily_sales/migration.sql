-- AlterTable
ALTER TABLE "idea_products" ADD COLUMN     "sold_today" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sold_yesterday" INTEGER NOT NULL DEFAULT 0;
