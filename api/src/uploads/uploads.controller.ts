import { Controller, Get, Param, ParseUUIDPipe, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators.js';
import { MAX_IMAGE_BYTES, uploadView, UploadsService } from './uploads.service.js';

@Controller('uploads')
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  /** multipart/form-data, trường "file". Vượt 20 MB bị multer chặn trước khi đọc hết. */
  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES + 1, files: 1 } }))
  async create(@UploadedFile() file: { originalname: string; buffer: Buffer; size: number } | undefined, @CurrentUser() me: AuthUser) {
    return { upload: uploadView(await this.uploads.create(file, me)) };
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser, @Res() res: Response) {
    const u = await this.uploads.getFor(id, me);
    const data = await this.uploads.read(u);
    res.setHeader('Content-Type', u.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(data);
  }
}
