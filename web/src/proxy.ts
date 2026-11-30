import { NextResponse, type NextRequest } from "next/server";

const SESSION_COOKIE = "mc_session";
const PUBLIC_PATHS = ["/login"];

/**
 * Kiểm tra nhanh: không có cookie phiên thì về /login.
 * Phiên thật (hết hạn, bị khoá, đổi mật khẩu) do backend xác minh ở layout.
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSession = Boolean(req.cookies.get(SESSION_COOKIE)?.value);
  if (!hasSession && !PUBLIC_PATHS.includes(pathname)) {
    const url = new URL("/login", req.nextUrl);
    if (pathname !== "/") url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|svg|jpg|ico)$).*)"],
};
