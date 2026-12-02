import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Res, UploadedFile, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { MAX_FILE_BYTES, MockupsService, type UploadedFile as File } from './mockups.service.js';

const upload = () => FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES, files: 1, fieldSize: 2 * 1024 * 1024 } });

function sendImage(res: Response, f: { body: Buffer; mimeType: string; name: string }, opts: { download?: boolean; immutable?: boolean } = {}) {
  res.setHeader('Content-Type', f.mimeType);
  res.setHeader('Cache-Control', opts.immutable === false ? 'private, no-store' : 'private, max-age=31536000, immutable');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${opts.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.send(f.body);
}

/**
 * Mockup: mọi người dùng xem cảnh, tải thiết kế lên và dựng ảnh; tạo / sửa / xoá cảnh chỉ Admin.
 * Ảnh đã dựng và thiết kế: người tạo hoặc Admin xoá được.
 */
@Controller('mockups')
export class MockupsController {
  constructor(private readonly mockups: MockupsService) {}

  // ---------------------------------------------------------------- cảnh

  @Get('scenes')
  scenes() {
    return this.mockups.listScenes();
  }

  /** multipart: file (ảnh nền trống), name */
  @Post('scenes')
  @Roles('ADMIN')
  @UseInterceptors(upload())
  createScene(@UploadedFile() file: File | undefined, @Body('name') name: unknown, @CurrentUser() me: AuthUser) {
    return this.mockups.createScene(file, name, me);
  }

  @Get('scenes/:id')
  scene(@Param('id') id: string) {
    return this.mockups.getScene(id);
  }

  /** { name?, slots? } */
  @Patch('scenes/:id')
  @Roles('ADMIN')
  updateScene(@Param('id') id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.mockups.updateScene(id, body, me);
  }

  /** Thay ảnh nền, đặt mặt nạ hoặc lớp phủ. multipart: file */
  @Put('scenes/:id/layers/:layer')
  @Roles('ADMIN')
  @UseInterceptors(upload())
  setLayer(@Param('id') id: string, @Param('layer') layer: string, @UploadedFile() file: File | undefined, @CurrentUser() me: AuthUser) {
    return this.mockups.setLayer(id, layer, file, me);
  }

  @Delete('scenes/:id/layers/:layer')
  @Roles('ADMIN')
  clearLayer(@Param('id') id: string, @Param('layer') layer: string, @CurrentUser() me: AuthUser) {
    return this.mockups.clearLayer(id, layer, me);
  }

  /** { ids: [...] } */
  @Post('scenes/delete')
  @HttpCode(200)
  @Roles('ADMIN')
  removeScenes(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.mockups.removeScenes(body, me);
  }

  /** base | mask | overlay | thumb (đường dẫn kèm ?v=phiên bản nên cache lâu được). */
  @Get('scenes/:id/files/:layer')
  async sceneFile(@Param('id') id: string, @Param('layer') layer: string, @Res() res: Response) {
    sendImage(res, await this.mockups.sceneFile(id, layer));
  }

  /** Dựng thử với vùng đang sửa. multipart: file (1–10 thiết kế, theo thứ tự), slots (JSON), width. Trả ảnh JPG, không lưu. */
  @Post('scenes/:id/preview')
  @HttpCode(200)
  @UseInterceptors(FilesInterceptor('file', 10, { limits: { fileSize: MAX_FILE_BYTES, files: 10, fieldSize: 2 * 1024 * 1024 } }))
  async preview(@Param('id') id: string, @UploadedFiles() files: File[] | undefined, @Body() body: Record<string, unknown>, @Res() res: Response) {
    const r = await this.mockups.preview(id, files ?? [], body?.slots, body?.width);
    res.setHeader('X-Render-Ms', String(r.ms));
    sendImage(res, { body: r.body, mimeType: 'image/jpeg', name: 'preview.jpg' }, { immutable: false });
  }

  // ---------------------------------------------------------------- thiết kế

  /** ?q=&page= */
  @Get('designs')
  designs(@Query() q: Record<string, string>) {
    return this.mockups.listDesigns(q);
  }

  @Post('designs')
  @UseInterceptors(upload())
  createDesign(@UploadedFile() file: File | undefined, @CurrentUser() me: AuthUser) {
    return this.mockups.createDesign(file, me);
  }

  @Get('designs/:id/file')
  async designFile(@Param('id') id: string, @Query('size') size: string | undefined, @Res() res: Response) {
    sendImage(res, await this.mockups.designFile(id, size === 'thumb'));
  }

  @Post('designs/delete')
  @HttpCode(200)
  removeDesigns(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.mockups.removeDesigns(body, me);
  }

  // ---------------------------------------------------------------- ảnh đã dựng

  /** { sceneId, designs: [{ source: archive|upload, id }], format, quality, width } */
  @Post('renders')
  render(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.mockups.render(body, me);
  }

  /** ?q=&sceneId=&page= */
  @Get('renders')
  renders(@Query() q: Record<string, string>) {
    return this.mockups.listRenders(q);
  }

  @Get('renders/:id/file')
  async renderFile(@Param('id') id: string, @Query('size') size: string | undefined, @Query('download') download: string | undefined, @Res() res: Response) {
    sendImage(res, await this.mockups.renderFile(id, size === 'thumb'), { download: download === '1' });
  }

  @Post('renders/delete')
  @HttpCode(200)
  removeRenders(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return this.mockups.removeRenders(body, me);
  }

  /** { ids: [...] } → một file ZIP (không nén lại), ghi theo luồng. */
  @Post('renders/zip')
  @HttpCode(200)
  async zip(@Body() body: unknown, @Res() res: Response) {
    const rows = await this.mockups.zipRows(body);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="mockup-${stamp}.zip"`);
    res.setHeader('Cache-Control', 'no-store');
    const write = (b: Buffer) => new Promise<void>((resolve, reject) => {
      if (res.destroyed) return reject(new Error('Người dùng đã huỷ tải'));
      if (res.write(b)) resolve();
      else res.once('drain', resolve);
    });
    try {
      await this.mockups.writeZip(rows, write);
      res.end();
    } catch {
      res.destroy();
    }
  }
}
