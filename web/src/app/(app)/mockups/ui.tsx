"use client";

import { ApiError } from "@/lib/api";
import { outlinePath, type Scene } from "@/lib/mockup";

export const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback);

/** Ảnh nhỏ của cảnh kèm viền các vùng đặt thiết kế. */
export function SceneThumb({ scene, className }: { scene: Pick<Scene, "width" | "height" | "thumbUrl" | "slots" | "name">; className?: string }) {
  return (
    <div className={`mk-thumb ${className ?? ""}`} style={{ aspectRatio: `${scene.width} / ${scene.height}` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={scene.thumbUrl} alt="" loading="lazy" />
      <svg viewBox={`0 0 ${scene.width} ${scene.height}`} aria-hidden="true" preserveAspectRatio="none">
        {scene.slots.map((s) => (
          <path key={s.id} d={outlinePath(s, 12)} className="mk-thumb-slot" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
    </div>
  );
}

export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div className="mk-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <span style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} />
    </div>
  );
}
