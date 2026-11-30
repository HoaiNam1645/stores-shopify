import bcrypt from 'bcryptjs';

const COST = 11;
export const MIN_PASSWORD_LENGTH = 10;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

/** Hash giả để so sánh khi email không tồn tại, giữ thời gian phản hồi như nhau. */
export const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', COST);
