import { Module } from '@nestjs/common';
import { IdeasModule } from '../ideas/ideas.module.js';
import { ListingsModule } from '../listings/listings.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { BatchRunner } from './batch-runner.js';
import { BatchesController } from './batches.controller.js';
import { BatchesService } from './batches.service.js';

@Module({
  imports: [IdeasModule, ListingsModule, TemplatesModule],
  controllers: [BatchesController],
  providers: [BatchesService, BatchRunner],
})
export class BatchesModule {}
