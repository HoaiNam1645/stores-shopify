-- AlterTable
ALTER TABLE "archive_refreshes" ADD COLUMN "input_tokens" INTEGER,
ADD COLUMN "output_tokens" INTEGER,
ADD COLUMN "cost_usd" DOUBLE PRECISION;
