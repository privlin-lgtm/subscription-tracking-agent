import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { appConfig } from "@/shared/config";
import { RateLimitedError } from "@/domain/errors";
import { authConfig, googleProvider } from "@/infrastructure/auth/auth.config";
import { app } from "@/infrastructure/composition";
import { clientIp } from "@/infrastructure/http/client-ip";

const { users } = app;

class RateLimitedSignin extends CredentialsSignin {
  code = "rate_limited";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  secret: appConfig.authSecret,
  providers: [
    googleProvider,
    Credentials({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        try {
          return await app.credentialsLogin.authenticate({
            email: String(credentials?.email ?? ""),
            password: String(credentials?.password ?? ""),
            ip: clientIp(request?.headers),
          });
        } catch (error) {
          if (error instanceof RateLimitedError) {
            throw new RateLimitedSignin();
          }
          throw error;
        }
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ user, account }) {
      if (account?.provider !== "google") {
        return true;
      }
      const email = user.email?.trim().toLowerCase();
      if (!email) {
        return false;
      }
      await users.findOrCreateByEmail(email);
      return true;
    },
    async jwt({ token, user, account, profile, trigger, session }) {
      if (user?.email) {
        const record = await users.findByEmail(user.email.trim().toLowerCase());
        if (record) {
          token.sub = record.id;
          token.email = record.email;
          return token;
        }
      }
      return authConfig.callbacks.jwt({ token, user, account, profile, trigger, session });
    },
  },
});
