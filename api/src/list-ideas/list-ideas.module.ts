import { Module } from '@nestjs/common';
import { ListIdeasClient } from './list-ideas.client.js';
import { ListIdeasController } from './list-ideas.controller.js';
import { ListIdeasService } from './list-ideas.service.js';
import { ReviewMatcher } from './review-matcher.js';

@Module({
  controllers: [ListIdeasController],
  providers: [ListIdeasService, ListIdeasClient, ReviewMatcher],
  exports: [ListIdeasService, ListIdeasClient, ReviewMatcher],
})
export class ListIdeasModule {}
