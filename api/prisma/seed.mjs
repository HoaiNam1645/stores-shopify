// Tạo Admin đầu tiên. Chạy: npm run seed
// Đọc ADMIN_EMAIL, ADMIN_NAME từ .env hoặc tham số: npm run seed -- admin@cty.com "Tên"
// Mật khẩu tạm in ra một lần; Admin phải đổi ở lần đăng nhập đầu.
import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

try {
  process.loadEnvFile();
} catch {}

const email = (process.argv[2] ?? process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
const name = (process.argv[3] ?? process.env.ADMIN_NAME ?? 'Quản trị viên').trim();
if (!email) {
  console.error('Thiếu email. Dùng: npm run seed -- admin@cty.com "Tên"');
  process.exit(1);
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
const temp = Array.from({ length: 14 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const prisma = new PrismaClient();
try {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`Đã có tài khoản ${email} (role ${existing.role}). Không thay đổi gì.`);
  } else {
    await prisma.user.create({
      data: { email, name, role: 'ADMIN', passwordHash: await bcrypt.hash(temp, 11), mustChangePassword: true },
    });
    console.log(`Đã tạo Admin ${email}`);
    console.log(`Mật khẩu tạm: ${temp}`);
  }
} finally {
  await prisma.$disconnect();
}
