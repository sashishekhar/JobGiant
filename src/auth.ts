import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { redirect } from "next/navigation";

/**
 * Single-user login: GitHub OAuth, and only the GitHub account named in
 * ALLOWED_GITHUB_LOGIN may sign in. Sessions are JWT cookies (no DB tables).
 *
 * Env: AUTH_SECRET, AUTH_GITHUB_ID, AUTH_GITHUB_SECRET, ALLOWED_GITHUB_LOGIN
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub],
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    signIn({ profile }) {
      const allowed = process.env.ALLOWED_GITHUB_LOGIN?.toLowerCase();
      return Boolean(allowed) && String(profile?.login ?? "").toLowerCase() === allowed;
    },
  },
});

/** Call at the top of every page, server action and route handler that isn't public. */
export async function requireUser() {
  const session = await auth();
  if (!session?.user) redirect("/login");
  return session.user;
}
