import { Module } from '@nestjs/common';
import { UploadsModule } from '../uploads/uploads.module.js';
import { MockupEngine } from './mockup-engine.js';
import { MockupsController } from './mockups.controller.js';
import { MockupsService } from './mockups.service.js';

@Module({
  imports: [UploadsModule],
  controllers: [MockupsController],
  providers: [MockupsService, MockupEngine],
  exports: [MockupEngine],
})
export class MockupsModule {}
