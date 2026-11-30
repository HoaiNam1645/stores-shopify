"use client";

import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { PublishForm } from "./publish-form";

/**
 * ?template=<id> chọn sẵn template (từ nút "Đăng sản phẩm" ở trang template).
 * ?idea=<storeId>:<productId> đăng từ sản phẩm TikTok ở Ideas.
 */
export function PublishNew() {
  const params = useSearchParams();
  const raw = params.get("idea");
  const idea = useMemo(() => {
    const m = raw?.match(/^(\d+):(\d+)$/);
    return m ? { storeId: Number(m[1]), productId: m[2]! } : undefined;
  }, [raw]);
  return <PublishForm key={raw ?? "new"} initialTemplateId={params.get("template") ?? undefined} idea={idea} />;
}
