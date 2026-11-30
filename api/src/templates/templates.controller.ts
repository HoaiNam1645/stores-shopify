import { Body, Controller, Delete, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Template } from '@prisma/client';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { TemplatesService } from './templates.service.js';

@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  private view(t: Template) {
    return {
      id: t.id,
      name: t.name,
      code: t.code,
      kind: t.kind,
      notes: t.notes,
      status: t.status,
      version: t.version,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      config: this.templates.config(t),
    };
  }

  /** Admin: kèm template đã lưu trữ khi ?archived=1. User: chỉ template đang dùng. */
  @Get()
  async list(@CurrentUser() me: AuthUser, @Query('archived') archived?: string) {
    return { templates: await this.templates.list(me, archived === '1') };
  }

  @Get('kinds')
  async kinds() {
    return { kinds: await this.templates.kinds() };
  }

  @Roles('ADMIN')
  @Get('presets')
  presets() {
    return { presets: this.templates.presets() };
  }

  @Roles('ADMIN')
  @Get('presets/:id')
  preset(@Param('id') id: string) {
    return { config: this.templates.presetConfig(id) };
  }

  @Roles('ADMIN')
  @Get('taxonomy')
  async taxonomy(@Query('q') q = '') {
    if (q.trim().length < 2) return { categories: [] };
    return { categories: await this.templates.searchTaxonomy(q.trim().slice(0, 100)) };
  }

  /** Chỉ tính toán từ dữ liệu gửi lên, không đọc/ghi DB: cả User (xem template) cũng cần. */
  /** Body: { json: <chuỗi JSON hoặc object> }. Trả bản nháp từng template, chưa lưu gì. */
  @Roles('ADMIN')
  @Post('import/preview')
  @HttpCode(200)
  importPreview(@Body() body: unknown) {
    return this.templates.importPreview(body);
  }

  @Post('preview')
  @HttpCode(200)
  preview(@Body() body: unknown) {
    return this.templates.preview(body);
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    const t = await this.templates.get(id, me);
    const a = this.templates.analyzeTemplate(t);
    return { template: this.view(t), summary: { variantCount: a.variantCount, priceMin: a.priceMin, priceMax: a.priceMax, errors: a.errors } };
  }

  @Roles('ADMIN')
  @Post()
  async create(@Body() body: unknown, @CurrentUser() me: AuthUser) {
    return { template: this.view(await this.templates.create(body, me)) };
  }

  @Roles('ADMIN')
  @Put(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @CurrentUser() me: AuthUser) {
    return { template: this.view(await this.templates.update(id, body, me)) };
  }

  @Roles('ADMIN')
  @Post(':id/duplicate')
  async duplicate(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    return { template: this.view(await this.templates.duplicate(id, me)) };
  }

  @Roles('ADMIN')
  @Post(':id/archive')
  @HttpCode(200)
  async archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    return { template: this.view(await this.templates.setStatus(id, 'ARCHIVED', me)) };
  }

  @Roles('ADMIN')
  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    return { template: this.view(await this.templates.setStatus(id, 'ACTIVE', me)) };
  }

  @Roles('ADMIN')
  @Delete(':id')
  @HttpCode(200)
  async remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() me: AuthUser) {
    await this.templates.remove(id, me);
    return { ok: true };
  }

  /** CSV chuẩn Shopify (cột như product_template.csv). ?title= tên sản phẩm mẫu. */
  @Roles('ADMIN')
  @Get(':id/export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportCsv(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('title') title = '',
    @CurrentUser() me: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { filename, csv } = await this.templates.exportCsv(id, title, me);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return '﻿' + csv;
  }
}
