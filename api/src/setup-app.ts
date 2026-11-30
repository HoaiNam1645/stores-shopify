import { type INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';

/** Cấu hình dùng chung cho main.ts và test e2e. */
export function setupApp(app: INestApplication): void {
  app.setGlobalPrefix('api');
  // JSON nhập template có thể lớn (nhiều template, nhiều biến thể): nâng giới hạn mặc định 100 KB.
  (app as NestExpressApplication).useBodyParser('json', { limit: '5mb' });
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      stopAtFirstError: true,
    }),
  );
  app.enableShutdownHooks();
}
