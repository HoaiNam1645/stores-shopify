import { Module } from '@nestjs/common';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CoreModule } from './common/core.module.js';
import { HealthController } from './health/health.controller.js';
import { BatchesModule } from './batches/batches.module.js';
import { IdeasModule } from './ideas/ideas.module.js';
import { ListIdeasModule } from './list-ideas/list-ideas.module.js';
import { BoardArchiveModule } from './board-archive/board-archive.module.js';
import { MockupsModule } from './mockups/mockups.module.js';
import { KeywordsModule } from './keywords/keywords.module.js';
import { ListingsModule } from './listings/listings.module.js';
import { CollectionsModule } from './collections/collections.module.js';
import { MenusModule } from './menus/menus.module.js';
import { UploadsModule } from './uploads/uploads.module.js';
import { StoresModule } from './stores/stores.module.js';
import { TemplatesModule } from './templates/templates.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [CoreModule, AuthModule, UsersModule, StoresModule, TemplatesModule, KeywordsModule, UploadsModule, ListingsModule, CollectionsModule, MenusModule, AnalyticsModule, IdeasModule, BatchesModule, ListIdeasModule, BoardArchiveModule, MockupsModule],
  controllers: [HealthController],
})
export class AppModule {}
