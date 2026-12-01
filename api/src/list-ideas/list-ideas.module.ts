import { Module } from '@nestjs/common';
import { ListIdeasClient } from './list-ideas.client.js';
import { ListIdeasController } from './list-ideas.controller.js';
import { ListIdeasService } from './list-ideas.service.js';

@Module({
  controllers: [ListIdeasController],
  providers: [ListIdeasService, ListIdeasClient],
  exports: [ListIdeasService, ListIdeasClient],
})
export class ListIdeasModule {}
