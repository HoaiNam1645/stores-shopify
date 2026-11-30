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
  await app.listen(Number(process.env.PORT ?? 4000));
}
await bootstrap();
