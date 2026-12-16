import { Injectable, Logger, type OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Slot } from './mockup-slots.js';
import { BRAND_SLUG } from '../common/brand.js';

const RENDER_DIR = path.resolve(import.meta.dirname, '../../render');
const SCRIPT = path.join(RENDER_DIR, 'mockup_worker.py');
const JOB_TIMEOUT_MS = 120_000;

export interface RawImage {
  path: string;
  w: number;
  h: number;
  cache?: boolean;
}

export interface RenderJob {
  base: RawImage;
  mask: RawImage | null;
  overlay: RawImage | null;
  slots: Slot[];
  /** Ảnh thiết kế đã chuẩn bị cho từng vùng (cùng thứ tự với slots); null = để trống vùng đó. */
  designs: (RawImage | null)[];
  out: { path: string; format: 'jpg' | 'png' | 'webp'; quality: number; width: number | null };
}

interface Pending {
  resolve: (r: { width: number; height: number; ms: number }) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

/** Một tiến trình Python thường trực; nhận một việc tại một thời điểm. */
class Worker {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private pending = new Map<string, Pending>();
  private stderr = '';
  busy = false;

  constructor(
    private readonly python: string,
    private readonly logger: Logger,
  ) {}

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      const proc = spawn(this.python, ['-I', SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
      this.proc = proc;
      let started = false;
      proc.on('error', (err) => {
        this.reset(new Error(`Không chạy được Python (${this.python}): ${err.message}`));
        if (!started) reject(err);
      });
      proc.on('exit', (code) => {
        const tail = this.stderr.trim().split('\n').slice(-3).join(' | ');
        this.reset(new Error(`Bộ dựng mockup dừng (mã ${code})${tail ? `: ${tail}` : ''}`));
        if (!started) reject(new Error(tail || `Python thoát với mã ${code}`));
      });
      proc.stderr.on('data', (d: Buffer) => {
        this.stderr = (this.stderr + d.toString()).slice(-4000);
      });
      createInterface({ input: proc.stdout }).on('line', (line) => {
        let msg: { ready?: boolean; opencv?: string; id?: string; ok?: boolean; error?: string; width?: number; height?: number; ms?: number };
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.ready) {
          started = true;
          this.logger.log(`Bộ dựng mockup sẵn sàng (OpenCV ${msg.opencv})`);
          resolve();
          return;
        }
        const p = msg.id ? this.pending.get(msg.id) : undefined;
        if (!p) return;
        this.pending.delete(msg.id!);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve({ width: msg.width!, height: msg.height!, ms: msg.ms ?? 0 });
        else p.reject(new Error(msg.error || 'Dựng mockup lỗi'));
      });
    });
    return this.ready;
  }

  private reset(err: Error) {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
    this.proc = null;
    this.ready = null;
  }

  async run(job: RenderJob): Promise<{ width: number; height: number; ms: number }> {
    await this.start();
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Dựng mockup quá lâu'));
        this.kill();
      }, JOB_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.proc!.stdin.write(`${JSON.stringify({ id, ...job })}\n`);
    });
  }

  kill() {
    this.proc?.kill();
  }
}

/**
 * Hàng đợi dựng mockup trên các tiến trình Python + OpenCV (render/mockup_worker.py).
 * Python: MOCKUP_PYTHON, mặc định render/.venv/bin/python (tạo bằng render/setup.sh), không có thì python3.
 */
@Injectable()
export class MockupEngine implements OnModuleDestroy {
  private readonly logger = new Logger(MockupEngine.name);
  private readonly workers: Worker[];
  private readonly waiting: (() => void)[] = [];
  readonly cacheDir = path.join(os.tmpdir(), `${BRAND_SLUG}-mockup`);

  constructor() {
    const venv = path.join(RENDER_DIR, '.venv', 'bin', 'python');
    const python = process.env.MOCKUP_PYTHON || (existsSync(venv) ? venv : 'python3');
    const n = Math.max(1, Math.min(8, Number(process.env.MOCKUP_WORKERS ?? Math.min(2, os.cpus().length))));
    this.workers = Array.from({ length: n }, () => new Worker(python, this.logger));
  }

  onModuleDestroy() {
    for (const w of this.workers) w.kill();
  }

  private async acquire(): Promise<Worker> {
    for (;;) {
      const free = this.workers.find((w) => !w.busy);
      if (free) {
        free.busy = true;
        return free;
      }
      await new Promise<void>((r) => this.waiting.push(r));
    }
  }

  private release(w: Worker) {
    w.busy = false;
    this.waiting.shift()?.();
  }

  async render(job: RenderJob) {
    const w = await this.acquire();
    try {
      return await w.run(job);
    } catch (err) {
      const msg = (err as Error).message;
      this.logger.error(msg);
      if (/Không chạy được Python|ENOENT|No module named/.test(msg)) {
        throw new ServiceUnavailableException('Máy chủ chưa cài bộ dựng mockup (Python + OpenCV): chạy api/render/setup.sh');
      }
      throw new ServiceUnavailableException(`Dựng mockup lỗi: ${msg.slice(0, 300)}`);
    } finally {
      this.release(w);
    }
  }

  /** Ghi file tạm (ghi rồi đổi tên, tránh việc khác đọc file dở). */
  async writeTemp(name: string, data: Buffer): Promise<string> {
    await mkdir(this.cacheDir, { recursive: true });
    const file = path.join(this.cacheDir, name);
    const tmp = `${file}.${randomUUID()}.part`;
    await writeFile(tmp, data);
    await rename(tmp, file);
    return file;
  }

  tempPath(ext: string) {
    return path.join(this.cacheDir, `job-${randomUUID()}.${ext}`);
  }

  async removeFiles(files: string[]) {
    await Promise.all(files.map((f) => rm(f, { force: true })));
  }
}
