import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { db } from '@/db/client';
import { account, session, user, verification } from '@/db/schema';
import { hashPassword, verifyPassword } from '@/server/password';
import { infrastructureSecret } from '@/server/secrets';

const baseUrl = process.env.BETTER_AUTH_URL?.trim() || process.env.APP_BASE_URL?.trim();

export const auth = betterAuth({
  appName: 'Standalone RAG Chatbot',
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: { user, session, account, verification },
  }),
  secret: infrastructureSecret(),
  baseURL: baseUrl || undefined,
  basePath: '/api/auth',
  trustedOrigins: baseUrl ? [baseUrl] : undefined,
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    password: {
      hash: hashPassword,
      verify: verifyPassword,
    },
  },
  user: {
    additionalFields: {
      role: {
        type: 'string',
        required: false,
        defaultValue: 'viewer',
        input: false,
      },
      mustChangePassword: {
        type: 'boolean',
        required: false,
        defaultValue: true,
        input: false,
      },
    },
  },
  session: {
    expiresIn: 60 * 60 * 12,
    updateAge: 60 * 30,
  },
  advanced: {
    cookiePrefix: 'rag_chatbot',
    useSecureCookies: process.env.NODE_ENV === 'production',
  },
});

export type TeamRole = 'owner' | 'admin' | 'editor' | 'viewer';
