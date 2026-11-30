import { Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../auth/decorators.js';
import { AnalyticsSyncService } from './analytics-sync.service.js';
import { AnalyticsService } from './analytics.service.js';

/** Thống kê: chỉ Admin (theo bảng phân quyền MVP). */
@Roles('ADMIN')
@Controller('analytics')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly sync: AnalyticsSyncService,
  ) {}

  @Get('overview')
  overview(@Query() query: Record<string, string>) {
    return this.analytics.overview(query);
  }

  @Get('stores/:id')
  store(@Param('id', ParseUUIDPipe) id: string, @Query() query: Record<string, string>) {
    return this.analytics.store(id, query);
  }

  @Get('stores/:id/export.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async csv(@Param('id', ParseUUIDPipe) id: string, @Query() query: Record<string, string>, @Res({ passthrough: true }) res: Response) {
    const { filename, csv } = await this.analytics.storeCsv(id, query);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return '﻿' + csv;
  }

  /** Kéo số ngay (mọi store, hoặc ?storeId=). Đang có lượt chạy thì chờ lượt đó. */
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Query('storeId') storeId?: string) {
    return { results: await this.sync.runAll(storeId || undefined) };
  }
}
