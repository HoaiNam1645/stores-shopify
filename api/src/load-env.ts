// Nạp .env trước mọi module khác (main.ts import file này đầu tiên), để hằng số đọc biến môi trường lúc nạp module (vd tên hệ thống) có giá trị đúng.
try {
  process.loadEnvFile();
} catch {
  // Không có .env: dùng biến môi trường của tiến trình.
}
