import crypto from 'node:crypto';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  JWT_SECRET: z.string().optional().default(''),
  JWT_EXPIRES_IN: z.string().trim().min(1).default('1h'),
  ALLOWED_ORIGINS: z.string().optional().default(''),
  DATA_DIR: z.string().trim().min(1).default('./server/data'),
  UPLOAD_DIR: z.string().trim().min(1).default('./server/storage/uploads'),
  MAX_FILE_SIZE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(2 * 1024 * 1024),
  MAX_ACADEMIC_IMPORT_RECORDS: z.coerce
    .number()
    .int()
    .positive()
    .default(25000),
  ALLOW_DEV_BEARER: z.string().optional().default('false'),
  ADMIN_SEED_EMAIL: z.string().optional().default(''),
  ADMIN_SEED_PASSWORD: z.string().optional().default(''),
});

export interface AppEnv {
  PORT: number;
  NODE_ENV: 'development' | 'production' | 'test';
  JWT_SECRET: string;
  JWT_EXPIRES_IN: string;
  ALLOWED_ORIGINS: string[];
  DATA_DIR: string;
  UPLOAD_DIR: string;
  MAX_FILE_SIZE_BYTES: number;
  MAX_ACADEMIC_IMPORT_RECORDS: number;
  ALLOW_DEV_BEARER: boolean;
  ADMIN_SEED_EMAIL: string;
  ADMIN_SEED_PASSWORD: string;
}

// Ephemeral fallback secret for local dev/tests when JWT_SECRET is not yet set in .env
let runtimeDevJwtSecret: string | null = null;

function getRuntimeDevSecret(): string {
  if (!runtimeDevJwtSecret) {
    runtimeDevJwtSecret = crypto.randomBytes(32).toString('hex');
  }
  return runtimeDevJwtSecret;
}

export function loadEnv(rawEnv: Record<string, string | undefined> = process.env): AppEnv {
  const normalizedEnv: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(rawEnv)) {
    const trimmed = typeof value === 'string' ? value.trim() : value;
    normalizedEnv[key] =
      trimmed === '' || trimmed === 'undefined' || trimmed === 'null'
        ? undefined
        : trimmed;
  }
  const rawDefaultAppPort = normalizedEnv.DEFAULT_APP_PORT;
  const rawNginxPort = normalizedEnv.NGINX_PORT;
  if (
    rawDefaultAppPort ||
    (rawNginxPort && normalizedEnv.PORT === rawNginxPort)
  ) {
    normalizedEnv.PORT = rawDefaultAppPort || '3000';
  }

  let result = envSchema.safeParse(normalizedEnv);
  if (!result.success) {
    const fallbackEnv: Record<string, string | undefined> = { ...normalizedEnv };
    for (const issue of result.error.issues) {
      const key = issue.path[0];
      if (typeof key === 'string' && key in fallbackEnv) {
        console.warn(
          `[env] Invalid value for ${key}; falling back to default (${issue.message}).`
        );
        delete fallbackEnv[key];
      }
    }
    result = envSchema.safeParse(fallbackEnv);
  }
  const parsed = result.success ? result.data : envSchema.parse({});

  let jwtSecret = parsed.JWT_SECRET.trim();
  if (!jwtSecret) {
    if (parsed.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET must be set in production.');
    }
    jwtSecret = getRuntimeDevSecret();
  }

  const allowedOrigins = parsed.ALLOWED_ORIGINS.split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  return {
    PORT: parsed.PORT,
    NODE_ENV: parsed.NODE_ENV,
    JWT_SECRET: jwtSecret,
    JWT_EXPIRES_IN: parsed.JWT_EXPIRES_IN,
    ALLOWED_ORIGINS: allowedOrigins,
    DATA_DIR: path.resolve(process.cwd(), parsed.DATA_DIR),
    UPLOAD_DIR: path.resolve(process.cwd(), parsed.UPLOAD_DIR),
    MAX_FILE_SIZE_BYTES: parsed.MAX_FILE_SIZE_BYTES,
    MAX_ACADEMIC_IMPORT_RECORDS: parsed.MAX_ACADEMIC_IMPORT_RECORDS,
    ALLOW_DEV_BEARER:
      parsed.NODE_ENV !== 'production' && parsed.ALLOW_DEV_BEARER.toLowerCase() === 'true',
    ADMIN_SEED_EMAIL: parsed.ADMIN_SEED_EMAIL.trim(),
    ADMIN_SEED_PASSWORD: parsed.ADMIN_SEED_PASSWORD,
  };
}

export const env: AppEnv = loadEnv();
