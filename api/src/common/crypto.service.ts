import { Inject, Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes, randomInt } from 'node:crypto';
import { APP_ENV, type AppEnv } from './env.js';

const PREFIX = 'v1';

/** AES-256-GCM. Output: v1:<iv>:<tag>:<ciphertext>, each part base64. */
@Injectable()
export class CryptoService {
  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.env.encryptionKey, iv);
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [PREFIX, iv.toString('base64'), tag.toString('base64'), data.toString('base64')].join(':');
  }

  decrypt(payload: string): string {
    const [prefix, iv, tag, data] = payload.split(':');
    if (prefix !== PREFIX || !iv || !tag || !data) throw new Error('Dữ liệu mã hoá không hợp lệ');
    const decipher = createDecipheriv('aes-256-gcm', this.env.encryptionKey, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  }
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';

/** Mật khẩu tạm 14 ký tự, bỏ các ký tự dễ nhầm (0/O, 1/l/I). */
export function generateTempPassword(length = 14): string {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}
