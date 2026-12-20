import 'dotenv/config';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function secret(name: string, devDefault: string): string {
  const v = env[name];
  if (!v || v === 'change-me' || v === 'change-me-too') {
    if (isProd) throw new Error(`${name} must be set to a strong random value in production`);
    return devDefault;
  }
  if (isProd && v.length < 32) throw new Error(`${name} must be at least 32 characters`);
  return v;
}

export const config = {
  isProd,
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/carwash',
  jwtSecret: secret('JWT_SECRET', 'dev-only-jwt-secret-not-for-production-0123456789'),
  fileSigningSecret: secret('FILE_SIGNING_SECRET', 'dev-only-file-secret-not-for-production-0123456789'),
  accessTokenTtlSec: 15 * 60,
  employeeSessionDays: 90,
  adminSessionDays: 30,
  storage: {
    driver: (env.STORAGE_DRIVER ?? 'local') as 'local' | 's3',
    dir: env.STORAGE_DIR ?? './storage-data',
    publicBaseUrl: env.PUBLIC_BASE_URL ?? 'http://localhost:3000',
    s3: {
      endpoint: env.S3_ENDPOINT,
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
  },
  signedUrlTtlSec: 300,
  corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  maxUploadBytes: 6 * 1024 * 1024,
  maxPhotosPerService: 3,
  publicRequireVehicle: env.PUBLIC_REQUIRE_VEHICLE === 'true',
  customerTokenTtlSec: 30 * 60,
};
