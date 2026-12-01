import { Module } from '@nestjs/common';
import { UploadsModule } from '../uploads/uploads.module.js';
import { BoardArchiveClient } from './board-archive.client.js';
import { BoardArchiveController } from './board-archive.controller.js';
import { BoardArchiveService } from './board-archive.service.js';

@Module({
  imports: [UploadsModule],
  controllers: [BoardArchiveController],
  providers: [BoardArchiveService, BoardArchiveClient],
  exports: [BoardArchiveService, BoardArchiveClient],
})
export class BoardArchiveModule {}
