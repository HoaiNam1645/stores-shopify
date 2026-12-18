import { Module } from '@nestjs/common';
import { ListingsModule } from '../listings/listings.module.js';
import { StoresModule } from '../stores/stores.module.js';
import { MenusController } from './menus.controller.js';
import { MenusService } from './menus.service.js';
import { ShopifyMenus } from './shopify-menus.js';

@Module({
  imports: [StoresModule, ListingsModule],
  controllers: [MenusController],
  providers: [MenusService, ShopifyMenus],
})
export class MenusModule {}
