import { Module } from '@nestjs/common';
import { UploadsModule } from '../uploads/uploads.module.js';
import { AiImageClient } from './ai-image.client.js';
import { ArchiveRefreshService } from './archive-refresh.service.js';
import { BoardArchiveClient } from './board-archive.client.js';
import { BoardArchiveController } from './board-archive.controller.js';
import { BoardArchiveService } from './board-archive.service.js';

@Module({
  imports: [UploadsModule],
  controllers: [BoardArchiveController],
  providers: [BoardArchiveService, BoardArchiveClient, ArchiveRefreshService, AiImageClient],
  exports: [BoardArchiveService, BoardArchiveClient, ArchiveRefreshService, AiImageClient],
})
export class BoardArchiveModule {}
