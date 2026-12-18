import { Module } from '@nestjs/common';
import { KeywordsModule } from '../keywords/keywords.module.js';
import { ListIdeasModule } from '../list-ideas/list-ideas.module.js';
import { StoresModule } from '../stores/stores.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { ListingsHistoryService } from './listings-history.service.js';
import { ListingsController } from './listings.controller.js';
import { ListingsService } from './listings.service.js';
import { ProductSyncService } from './product-sync.service.js';
import { PublishRunner } from './publish-runner.js';
import { ReviewPublisher } from './review-publisher.js';
import { ShopifyCollections } from '../collections/shopify-collections.js';
import { ShopifyCatalog } from './shopify-catalog.js';

@Module({
  imports: [StoresModule, TemplatesModule, KeywordsModule, UploadsModule, ListIdeasModule],
  controllers: [ListingsController],
  providers: [ListingsService, ListingsHistoryService, PublishRunner, ReviewPublisher, ShopifyCatalog, ShopifyCollections, ProductSyncService],
  exports: [ListingsService, PublishRunner, ShopifyCatalog, ShopifyCollections],
})
export class ListingsModule {}
