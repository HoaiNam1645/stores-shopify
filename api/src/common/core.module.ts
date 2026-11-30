import { Global, Module } from '@nestjs/common';
import { StoreAccessService } from '../access/store-access.service.js';
import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CryptoService } from './crypto.service.js';
import { APP_ENV, loadEnv } from './env.js';

@Global()
@Module({
  providers: [{ provide: APP_ENV, useFactory: loadEnv }, PrismaService, CryptoService, AuditService, StoreAccessService],
  exports: [APP_ENV, PrismaService, CryptoService, AuditService, StoreAccessService],
})
export class CoreModule {}
