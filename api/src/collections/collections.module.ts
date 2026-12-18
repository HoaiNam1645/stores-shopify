import { Module } from '@nestjs/common';
import { ListingsModule } from '../listings/listings.module.js';
import { StoresModule } from '../stores/stores.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { CollectionsController } from './collections.controller.js';
import { CollectionsService } from './collections.service.js';

@Module({
  imports: [StoresModule, ListingsModule, UploadsModule],
  controllers: [CollectionsController],
  providers: [CollectionsService],
})
export class CollectionsModule {}
