import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { setupApp } from './setup-app.js';

async function bootstrap() {
  try {
    process.loadEnvFile();
  } catch {
    // Không có .env: dùng biến môi trường của tiến trình.
  }
  const app = await NestFactory.create(AppModule);
  setupApp(app);
  // HOST (vd 127.0.0.1) để API chỉ nhận kết nối nội bộ sau nginx; không đặt thì nghe mọi địa chỉ như trước.
  const host = process.env.HOST?.trim();
  await (host ? app.listen(Number(process.env.PORT ?? 4000), host) : app.listen(Number(process.env.PORT ?? 4000)));
}
await bootstrap();
