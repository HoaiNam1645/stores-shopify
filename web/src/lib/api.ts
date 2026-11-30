"use client";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}

function messageFrom(body: unknown, status: number): string {
  if (body && typeof body === "object" && "message" in body) {
    const m = (body as { message: unknown }).message;
    if (Array.isArray(m)) return m.join(". ");
    if (typeof m === "string") return m;
  }
  if (status >= 500) return "Máy chủ gặp lỗi. Thử lại sau.";
  return `Yêu cầu thất bại (${status})`;
}

/** Gọi backend qua /api (cùng origin). 401 → về trang đăng nhập; cần đổi mật khẩu → trang đổi mật khẩu. */
export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? (init?.body ? "POST" : "GET"),
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
      body: init?.body ? JSON.stringify(init.body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError("Không kết nối được máy chủ", 0);
  }
  const text = await res.text();
  const body: unknown = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const code = body && typeof body === "object" && "code" in body ? String((body as { code: unknown }).code) : undefined;
    // Nạp lại cả trang (không dùng router) để xoá sạch trạng thái của phiên cũ.
    if (res.status === 401 && !path.startsWith("/auth/login") && !path.startsWith("/auth/change-password")) {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login");
    } else if (code === "PASSWORD_CHANGE_REQUIRED") {
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/change-password");
    }
    throw new ApiError(messageFrom(body, res.status), res.status, code);
  }
  return body as T;
}
