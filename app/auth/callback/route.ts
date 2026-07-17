import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? requestUrl.origin;

  return NextResponse.redirect(
    new URL("/login?error=legacy_callback_disabled", appUrl),
  );
}
