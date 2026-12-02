import { NextRequest, NextResponse } from "next/server";
import { COOKIE, authEnabled, verifySessionToken } from "./lib/auth";

export async function middleware(req: NextRequest) {
  if (!authEnabled()) return NextResponse.next();
  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname.startsWith("/_next") || pathname === "/favicon.ico") return NextResponse.next();
  if (await verifySessionToken(req.cookies.get(COOKIE)?.value)) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  // runtime Node: zmienne środowiskowe (APP_PASSWORD) czytane przy uruchomieniu, nie przy budowaniu
  runtime: "nodejs",
  // Żądania akcji serwera (formularze) omijają middleware: w runtime Node middleware z await
  // potrafiło zgubić treść żądania (puste pola formularza przy pierwszym wysłaniu).
  // Akcje same sprawdzają sesję (requireAuth w app/actions.ts).
  matcher: [{ source: "/((?!_next/static|_next/image).*)", missing: [{ type: "header", key: "next-action" }] }],
};
