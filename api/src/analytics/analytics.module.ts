import { Module } from '@nestjs/common';
import { StoresModule } from '../stores/stores.module.js';
import { AnalyticsSyncService } from './analytics-sync.service.js';
import { AnalyticsController } from './analytics.controller.js';
import { AnalyticsService } from './analytics.service.js';
import { FxService, FxSource } from './fx.service.js';
import { ShopifyQl } from './shopifyql.js';

@Module({
  imports: [StoresModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService, AnalyticsSyncService, FxService, FxSource, ShopifyQl],
  exports: [FxService],
})
export class AnalyticsModule {}
