"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { BRAND_SLUG } from "@/lib/brand";

/** Số sản phẩm tối đa mỗi lô đăng (khớp với API). */
export const MAX_BATCH = 50;

export interface SelectedIdea {
  storeId: number;
  productId: string;
  title: string;
  image: string | null;
  storeName: string;
  /** Trang sản phẩm gốc (List Ideas); trống = trang Ideas TikTok. */
  href?: string;
}

/** Sản phẩm List Ideas dùng store 0 trong khoá "store:product". */
export const LIST_IDEAS_STORE = 0;

/** Trang sản phẩm gốc của một mục đang chọn. */
export const ideaHref = (x: { storeId: number; productId: string; href?: string }) =>
  x.href ?? (x.storeId === LIST_IDEAS_STORE ? `/list-ideas/${x.productId}` : `/ideas/${x.storeId}/${x.productId}`);

const KEY = `${BRAND_SLUG}.ideas.selection`;
const EVENT = `${BRAND_SLUG}-ideas-selection`;

export const ideaKey = (x: { storeId: number; productId: string }) => `${x.storeId}:${x.productId}`;

/** Bản trong bộ nhớ: dùng khi sessionStorage không ghi được (chế độ riêng tư). */
let memory = "[]";

function snapshot(): string {
  try {
    return sessionStorage.getItem(KEY) ?? memory;
  } catch {
    return memory;
  }
}

function parse(raw: string): SelectedIdea[] {
  try {
    const list = JSON.parse(raw) as SelectedIdea[];
    return Array.isArray(list) ? list.slice(0, MAX_BATCH) : [];
  } catch {
    return [];
  }
}

function write(list: SelectedIdea[]) {
  memory = JSON.stringify(list);
  try {
    sessionStorage.setItem(KEY, memory);
  } catch {
    /* giữ trong bộ nhớ */
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}

/**
 * Sản phẩm Ideas đang chọn để đăng hàng loạt. Giữ khi đổi trang, lọc, sang trang đăng hàng loạt
 * (sessionStorage của tab này).
 */
export function useIdeaSelection() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "[]");
  const list = useMemo(() => parse(raw), [raw]);
  const set = useCallback((next: SelectedIdea[]) => write(next), []);

  const has = useCallback((x: { storeId: number; productId: string }) => list.some((s) => ideaKey(s) === ideaKey(x)), [list]);

  /** Thêm; trả số bị bỏ vì vượt giới hạn. */
  const add = useCallback(
    (items: SelectedIdea[]) => {
      const keys = new Set(list.map(ideaKey));
      const fresh = items.filter((i) => !keys.has(ideaKey(i)));
      const room = Math.max(0, MAX_BATCH - list.length);
      set([...list, ...fresh.slice(0, room)]);
      return Math.max(0, fresh.length - room);
    },
    [list, set],
  );

  const remove = useCallback((items: { storeId: number; productId: string }[]) => {
    const drop = new Set(items.map(ideaKey));
    set(list.filter((s) => !drop.has(ideaKey(s))));
  }, [list, set]);

  return { list, has, add, remove, clear: () => set([]), set };
}
