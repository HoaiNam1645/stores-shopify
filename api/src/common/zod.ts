import { BadRequestException } from '@nestjs/common';
import type { z } from 'zod';

/** Zod → 400 với thông báo kèm vị trí, ví dụ "config.groups.1.price: Giá không được âm". */
export function parseOrThrow<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const messages = r.error.issues.slice(0, 20).map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
  throw new BadRequestException(messages);
}
