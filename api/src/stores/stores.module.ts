import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { ShopifyClient } from './shopify.client.js';
import { StoreSyncService } from './store-sync.service.js';
import { StoresController } from './stores.controller.js';
import { StoresService } from './stores.service.js';

@Module({
  imports: [ScheduleModule.forRoot()],
  controllers: [StoresController],
  providers: [StoresService, ShopifyClient, StoreSyncService],
  exports: [StoresService, ShopifyClient],
})
export class StoresModule {}
