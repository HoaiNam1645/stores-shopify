import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module.js';
import { ListIdeasModule } from '../list-ideas/list-ideas.module.js';
import { TemplatesModule } from '../templates/templates.module.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { FelineIdeasClient } from './feline-ideas.client.js';
import { IdeaImageFetcher } from './idea-images.fetcher.js';
import { IdeasPublishService } from './ideas-publish.service.js';
import { IdeasController } from './ideas.controller.js';
import { IdeasService } from './ideas.service.js';

@Module({
  imports: [TemplatesModule, UploadsModule, AnalyticsModule, ListIdeasModule],
  controllers: [IdeasController],
  providers: [IdeasService, IdeasPublishService, FelineIdeasClient, IdeaImageFetcher],
  exports: [IdeasService, IdeasPublishService],
})
export class IdeasModule {}
