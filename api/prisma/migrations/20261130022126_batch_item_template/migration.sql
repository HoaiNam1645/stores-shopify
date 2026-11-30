-- AlterTable
ALTER TABLE "listing_batch_items" ADD COLUMN     "template_id" TEXT;

-- AddForeignKey
ALTER TABLE "listing_batch_items" ADD CONSTRAINT "listing_batch_items_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;
