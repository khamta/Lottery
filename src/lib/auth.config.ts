import type { NextAuthConfig } from "next-auth";

/**
 * ส่วนที่ edge runtime (middleware) ใช้ได้ — ห้าม import prisma/bcrypt ที่นี่
 *
 * หมายเหตุเรื่อง basePath: ไม่ตั้ง basePath เป็น "/lty/api/auth" ที่นี่
 * เพราะ Next.js App Router ตัด basePath ("/lty") ออกจาก req.url ก่อนส่งเข้า Route Handler
 * ทำให้ฝั่ง server เห็น "/api/auth/..." เสมอ (ส่วนฝั่งเบราว์เซอร์ตั้ง basePath="/lty/api/auth" ที่ <SessionProvider>)
 */
export const authConfig = {
  pages: {
    signIn: "/login",
    error: "/login",
  },
  session: { strategy: "jwt" },
  callbacks: {
    authorized({ auth, request }) {
      const isLoggedIn = !!auth?.user;
      const { pathname } = request.nextUrl;
      const isAuthPage = pathname === "/login" || pathname === "/register";
      const isProtected =
        pathname.startsWith("/dashboard") ||
        pathname.startsWith("/products") ||
        pathname.startsWith("/settings") ||
        pathname.startsWith("/profile");

      if (isAuthPage && isLoggedIn) {
        const url = request.nextUrl.clone();
        url.pathname = "/dashboard";
        url.search = "";
        return Response.redirect(url);
      }
      if (isProtected && !isLoggedIn) return false;
      return true;
    },
    jwt({ token, user }) {
      if (user) {
        token.id = user.id as string;
        token.role = (user as { role?: string }).role ?? "USER";
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as "ADMIN" | "USER";
      }
      return session;
    },
  },
  providers: [],
} satisfies NextAuthConfig;
