import { randomBytes } from 'node:crypto';
import { CryptoService, generateTempPassword } from './crypto.service.js';
import type { AppEnv } from './env.js';

const env = { encryptionKey: randomBytes(32) } as AppEnv;

describe('CryptoService', () => {
  const crypto = new CryptoService(env);

  it('mã hoá rồi giải mã ra đúng chuỗi gốc', () => {
    const secret = 'shpss_example_secret_value';
    const enc = crypto.encrypt(secret);
    expect(enc).not.toContain(secret);
    expect(crypto.decrypt(enc)).toBe(secret);
  });

  it('mỗi lần mã hoá cho kết quả khác nhau (IV ngẫu nhiên)', () => {
    expect(crypto.encrypt('x')).not.toBe(crypto.encrypt('x'));
  });

  it('từ chối dữ liệu bị sửa', () => {
    const parts = crypto.encrypt('secret').split(':');
    parts[3] = Buffer.from('tampered').toString('base64');
    expect(() => crypto.decrypt(parts.join(':'))).toThrow();
  });

  it('từ chối khi đổi khoá', () => {
    const other = new CryptoService({ encryptionKey: randomBytes(32) } as AppEnv);
    expect(() => other.decrypt(crypto.encrypt('secret'))).toThrow();
  });
});

describe('generateTempPassword', () => {
  it('14 ký tự, không có ký tự dễ nhầm', () => {
    for (let i = 0; i < 50; i++) {
      const p = generateTempPassword();
      expect(p).toHaveLength(14);
      expect(p).not.toMatch(/[0O1lI]/);
    }
  });
});
