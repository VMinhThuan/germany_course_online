import { z } from "zod";

const optionalText = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().optional(),
);
const truthy = z.preprocess(
  (value) => (value === undefined ? "false" : value),
  z.enum(["true", "false"]).transform((value) => value === "true"),
);
const enabledByDefault = z.preprocess(
  (value) => (value === undefined ? "true" : value),
  z.enum(["true", "false"]).transform((value) => value === "true"),
);

const environmentSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  MONGODB_URI: z
    .string()
    .min(1)
    .refine(
      (value) =>
        value.startsWith("mongodb://") || value.startsWith("mongodb+srv://"),
    ),
  MONGODB_DB_NAME: z
    .string()
    .trim()
    .min(1)
    .regex(/^[A-Za-z0-9_-]+$/),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().url(),
  JWT_AUDIENCE: z.string().trim().min(1),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(3600)
    .default(900),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  APP_ORIGINS: z.string().trim().min(1),
  LESSON_COMMENTS_ENABLED: enabledByDefault,
  COOKIE_SECURE: truthy.default(false),
  COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).optional(),
  PASSWORD_RESET_URL: optionalText.pipe(z.string().url().optional()),
  SMTP_HOST: optionalText,
  SMTP_PORT: z.preprocess(
    (value) =>
      value === "" || value === undefined ? undefined : Number(value),
    z.number().int().min(1).max(65_535).optional(),
  ),
  SMTP_SECURE: truthy,
  SMTP_USER: optionalText,
  SMTP_PASSWORD: optionalText,
  SMTP_FROM: optionalText,
  ADMIN_NOTIFICATION_EMAIL: optionalText.pipe(z.string().email().optional()),
  VIETQR_BANK_BIN: optionalText.pipe(
    z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
  ),
  VIETQR_ACCOUNT_NO: optionalText.pipe(
    z
      .string()
      .regex(/^\d{4,32}$/)
      .optional(),
  ),
  VIETQR_ACCOUNT_NAME: optionalText.pipe(z.string().trim().max(160).optional()),
  VIETQR_TEMPLATE: z.preprocess(
    (value) => (value === "" || value === undefined ? "compact2" : value),
    z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
  ),
  MEDIA_S3_ENDPOINT: optionalText.pipe(z.string().url().optional()),
  MEDIA_S3_BUCKET: optionalText,
  MEDIA_S3_REGION: optionalText,
  MEDIA_S3_ACCESS_KEY_ID: optionalText,
  MEDIA_S3_SECRET_ACCESS_KEY: optionalText,
  MEDIA_SIGNED_URL_TTL_SECONDS: z.coerce
    .number()
    .int()
    .min(60)
    .max(900)
    .default(300),
  MEDIA_CLEANUP_RETENTION_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(24),
  MEDIA_CLEANUP_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(25),
  MEDIA_CLEANUP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  CRON_SECRET: optionalText.pipe(z.string().min(16).max(256).optional()),
  MEDIA_PROVIDER: optionalText.pipe(
    z.enum(["S3_COMPATIBLE", "CLOUDINARY"]).optional(),
  ),
  CLOUDINARY_CLOUD_NAME: optionalText.pipe(
    z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,120}$/)
      .optional(),
  ),
  CLOUDINARY_API_KEY: optionalText,
  CLOUDINARY_API_SECRET: optionalText,
  CLOUDINARY_PDF_FOLDER: optionalText.pipe(
    z
      .string()
      .max(230)
      .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/)
      .optional(),
  ),
  CLOUDINARY_AUDIO_FOLDER: optionalText.pipe(
    z
      .string()
      .max(230)
      .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/)
      .optional(),
  ),
  CLOUDINARY_COURSE_BANNER_FOLDER: optionalText.pipe(
    z
      .string()
      .max(230)
      .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/)
      .optional(),
  ),
  CLOUDINARY_LESSON_AUDIO_FOLDER: optionalText.pipe(
    z
      .string()
      .max(230)
      .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/)
      .optional(),
  ),
  CLOUDINARY_WEB_CONTENT_FOLDER: optionalText.pipe(
    z
      .string()
      .max(230)
      .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/)
      .optional(),
  ),
  CLOUDINARY_LESSON_VIDEO_FOLDER: optionalText.pipe(
    z
      .string()
      .max(230)
      .regex(/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/)
      .optional(),
  ),
  CLOUDINARY_FOLDER_MODE: z.enum(["fixed", "dynamic"]).optional(),
});

export type MediaProvider = "S3_COMPATIBLE" | "CLOUDINARY";

export type AppConfig = {
  nodeEnv: "development" | "test" | "production";
  port: number;
  mongoUri: string;
  databaseName: string;
  jwtAccessSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  accessTokenTtlSeconds: number;
  sessionTtlDays: number;
  allowedOrigins: string[];
  lessonCommentsEnabled: boolean;
  cookieSecure: boolean;
  cookieSameSite: "lax" | "strict" | "none";
  passwordResetUrl: string | undefined;
  smtp:
    | {
        host: string;
        port: number;
        secure: boolean;
        user: string | undefined;
        password: string | undefined;
        from: string;
      }
    | undefined;
  adminNotificationEmail?: string;
  vietQr?:
    | {
        bankBin: string;
        accountNumber: string;
        accountName?: string;
        template: string;
      }
    | undefined;
  mediaStorage:
    | {
        endpoint: string;
        bucket: string;
        region: string;
        accessKeyId: string;
        secretAccessKey: string;
        signedUrlTtlSeconds: number;
      }
    | undefined;
  mediaProvider: MediaProvider | undefined;
  mediaCleanupRetentionHours: number;
  mediaCleanupBatchSize: number;
  mediaCleanupMaxAttempts: number;
  cronSecret?: string;
  cloudinaryMedia:
    | {
        cloudName: string;
        apiKey: string;
        apiSecret: string;
        pdfFolder: string;
        audioFolder: string;
        courseBannerFolder: string;
        lessonAudioFolder: string;
        webContentFolder?: string;
        lessonVideoFolder?: string;
        folderMode: "fixed" | "dynamic";
        signedUrlTtlSeconds: number;
      }
    | undefined;
};

export function parseEnvironment(
  input: NodeJS.ProcessEnv | Record<string, string | undefined>,
): AppConfig {
  const parsed = environmentSchema.safeParse(input);
  if (!parsed.success) {
    const fields = parsed.error.issues
      .map((issue) => issue.path.join(".") || "environment")
      .join(", ");
    throw new Error(`Invalid environment configuration: ${fields}`);
  }

  const env = parsed.data;
  const cookieSameSite =
    env.COOKIE_SAME_SITE ?? (env.NODE_ENV === "production" ? "none" : "lax");
  const origins = env.APP_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  let normalizedOrigins: string[];
  try {
    normalizedOrigins = origins.map((origin) => {
      const parsedOrigin = new URL(origin);
      if (
        !["http:", "https:"].includes(parsedOrigin.protocol) ||
        parsedOrigin.origin !== origin
      )
        throw new Error();
      return parsedOrigin.origin;
    });
  } catch {
    throw new Error("Invalid environment configuration: APP_ORIGINS");
  }
  if (
    !normalizedOrigins.length ||
    new Set(normalizedOrigins).size !== normalizedOrigins.length
  ) {
    throw new Error("Invalid environment configuration: APP_ORIGINS");
  }
  if (
    env.NODE_ENV === "production" &&
    normalizedOrigins.some((origin) => new URL(origin).protocol !== "https:")
  ) {
    throw new Error(
      "Invalid environment configuration: APP_ORIGINS must use HTTPS in production",
    );
  }
  if (
    env.NODE_ENV === "production" &&
    env.PASSWORD_RESET_URL &&
    new URL(env.PASSWORD_RESET_URL).protocol !== "https:"
  ) {
    throw new Error(
      "Invalid environment configuration: PASSWORD_RESET_URL must use HTTPS in production",
    );
  }

  let mongoHost: string;
  try {
    mongoHost = new URL(
      env.MONGODB_URI.replace(/^mongodb\+srv:/, "https:").replace(
        /^mongodb:/,
        "http:",
      ),
    ).hostname.replace(/^\[|\]$/g, "");
  } catch {
    throw new Error("Invalid environment configuration: MONGODB_URI");
  }
  if (
    env.NODE_ENV !== "production" &&
    !["localhost", "127.0.0.1", "::1"].includes(mongoHost)
  ) {
    throw new Error(
      "Invalid environment configuration: development/test MongoDB must use a loopback host",
    );
  }
  if (
    env.NODE_ENV === "test" &&
    !env.MONGODB_DB_NAME.toLowerCase().includes("test")
  ) {
    throw new Error(
      'Invalid environment configuration: test database name must include "test"',
    );
  }
  if (
    env.NODE_ENV === "production" &&
    (!env.COOKIE_SECURE || (cookieSameSite === "none" && !env.COOKIE_SECURE))
  ) {
    throw new Error(
      "Invalid environment configuration: production refresh cookies must be Secure",
    );
  }
  if (
    env.NODE_ENV === "development" &&
    /(^|[_-])(test|testing|prod|production)([_-]|$)/i.test(env.MONGODB_DB_NAME)
  ) {
    throw new Error(
      "Invalid environment configuration: development database name must be development-scoped",
    );
  }
  if (
    env.NODE_ENV === "production" &&
    /(^|[_-])(dev|development|test|testing)([_-]|$)/i.test(env.MONGODB_DB_NAME)
  ) {
    throw new Error(
      "Invalid environment configuration: production database name cannot be development/test-scoped",
    );
  }

  const smtpValues = [env.SMTP_HOST, env.SMTP_PORT, env.SMTP_FROM];
  const anySmtp = [
    env.SMTP_HOST,
    env.SMTP_PORT,
    env.SMTP_USER,
    env.SMTP_PASSWORD,
    env.SMTP_FROM,
  ].some((value) => value !== undefined);
  if (anySmtp && smtpValues.some((value) => value === undefined)) {
    throw new Error(
      "Invalid environment configuration: SMTP_HOST, SMTP_PORT, and SMTP_FROM are required together",
    );
  }
  if (anySmtp && Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASSWORD)) {
    throw new Error(
      "Invalid environment configuration: SMTP_USER and SMTP_PASSWORD must be provided together",
    );
  }
  if (anySmtp && !env.PASSWORD_RESET_URL) {
    throw new Error(
      "Invalid environment configuration: PASSWORD_RESET_URL is required when SMTP is configured",
    );
  }

  const vietQrValues = [env.VIETQR_BANK_BIN, env.VIETQR_ACCOUNT_NO];
  const anyVietQr = vietQrValues.some((value) => value !== undefined);
  if (anyVietQr && vietQrValues.some((value) => value === undefined)) {
    throw new Error(
      "Invalid environment configuration: VIETQR_BANK_BIN and VIETQR_ACCOUNT_NO are required together",
    );
  }

  const mediaValues = [
    env.MEDIA_S3_ENDPOINT,
    env.MEDIA_S3_BUCKET,
    env.MEDIA_S3_REGION,
    env.MEDIA_S3_ACCESS_KEY_ID,
    env.MEDIA_S3_SECRET_ACCESS_KEY,
  ];
  const anyMedia = mediaValues.some((value) => value !== undefined);
  if (anyMedia && mediaValues.some((value) => value === undefined)) {
    throw new Error(
      "Invalid environment configuration: all MEDIA_S3_* settings are required together",
    );
  }
  if (anyMedia) {
    const endpoint = new URL(env.MEDIA_S3_ENDPOINT!);
    if (
      !["http:", "https:"].includes(endpoint.protocol) ||
      (env.NODE_ENV === "production" && endpoint.protocol !== "https:")
    ) {
      throw new Error(
        "Invalid environment configuration: MEDIA_S3_ENDPOINT must use HTTPS in production",
      );
    }
  }

  const cloudinaryValues = [
    env.CLOUDINARY_CLOUD_NAME,
    env.CLOUDINARY_API_KEY,
    env.CLOUDINARY_API_SECRET,
  ];
  const anyCloudinary = cloudinaryValues.some((value) => value !== undefined);
  if (anyCloudinary && cloudinaryValues.some((value) => value === undefined)) {
    throw new Error(
      "Invalid environment configuration: CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET are required together",
    );
  }
  if (anyCloudinary && !env.MEDIA_PROVIDER) {
    throw new Error(
      "Invalid environment configuration: set MEDIA_PROVIDER=CLOUDINARY when Cloudinary credentials are configured",
    );
  }
  if (env.MEDIA_PROVIDER === "CLOUDINARY" && !anyCloudinary) {
    throw new Error(
      "Invalid environment configuration: Cloudinary credentials are required when MEDIA_PROVIDER=CLOUDINARY",
    );
  }
  if (anyCloudinary && !env.CLOUDINARY_FOLDER_MODE) {
    throw new Error(
      "Invalid environment configuration: CLOUDINARY_FOLDER_MODE must be explicitly set to fixed or dynamic",
    );
  }
  if (env.MEDIA_PROVIDER === "S3_COMPATIBLE" && !anyMedia) {
    throw new Error(
      "Invalid environment configuration: complete MEDIA_S3_* settings are required when MEDIA_PROVIDER=S3_COMPATIBLE",
    );
  }
  const mediaProvider =
    env.MEDIA_PROVIDER ?? (anyMedia ? "S3_COMPATIBLE" : undefined);
  const cloudinaryPdfFolder = env.CLOUDINARY_PDF_FOLDER ?? "lesson-pdf";
  const cloudinaryAudioFolder = env.CLOUDINARY_AUDIO_FOLDER ?? "quiz-audio";
  const cloudinaryCourseBannerFolder =
    env.CLOUDINARY_COURSE_BANNER_FOLDER ?? "course-banner";
  const cloudinaryLessonAudioFolder =
    env.CLOUDINARY_LESSON_AUDIO_FOLDER ?? "lesson-audio";
  const cloudinaryWebContentFolder =
    env.CLOUDINARY_WEB_CONTENT_FOLDER ?? "web-content";
  const cloudinaryLessonVideoFolder =
    env.CLOUDINARY_LESSON_VIDEO_FOLDER ?? "lesson-videos";
  const cloudinaryFolders = [
    cloudinaryPdfFolder,
    cloudinaryAudioFolder,
    cloudinaryCourseBannerFolder,
    cloudinaryLessonAudioFolder,
    cloudinaryWebContentFolder,
    cloudinaryLessonVideoFolder,
  ];
  if (
    anyCloudinary &&
    cloudinaryFolders.some((folder, index) =>
      cloudinaryFolders
        .slice(index + 1)
        .some((other) => foldersOverlap(folder, other)),
    )
  ) {
    throw new Error(
      "Invalid environment configuration: Cloudinary media folders must be different",
    );
  }

  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    mongoUri: env.MONGODB_URI,
    databaseName: env.MONGODB_DB_NAME,
    jwtAccessSecret: env.JWT_ACCESS_SECRET,
    jwtIssuer: env.JWT_ISSUER,
    jwtAudience: env.JWT_AUDIENCE,
    accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
    sessionTtlDays: env.SESSION_TTL_DAYS,
    allowedOrigins: normalizedOrigins,
    lessonCommentsEnabled: env.LESSON_COMMENTS_ENABLED,
    cookieSecure: env.COOKIE_SECURE,
    cookieSameSite,
    passwordResetUrl: env.PASSWORD_RESET_URL,
    smtp: anySmtp
      ? {
          host: env.SMTP_HOST!,
          port: env.SMTP_PORT!,
          secure: env.SMTP_SECURE,
          user: env.SMTP_USER,
          password: env.SMTP_PASSWORD,
          from: env.SMTP_FROM!,
        }
      : undefined,
    ...(env.ADMIN_NOTIFICATION_EMAIL
      ? { adminNotificationEmail: env.ADMIN_NOTIFICATION_EMAIL }
      : {}),
    vietQr: anyVietQr
      ? {
          bankBin: env.VIETQR_BANK_BIN!,
          accountNumber: env.VIETQR_ACCOUNT_NO!,
          ...(env.VIETQR_ACCOUNT_NAME
            ? { accountName: env.VIETQR_ACCOUNT_NAME }
            : {}),
          template: env.VIETQR_TEMPLATE,
        }
      : undefined,
    mediaStorage: anyMedia
      ? {
          endpoint: env.MEDIA_S3_ENDPOINT!,
          bucket: env.MEDIA_S3_BUCKET!,
          region: env.MEDIA_S3_REGION!,
          accessKeyId: env.MEDIA_S3_ACCESS_KEY_ID!,
          secretAccessKey: env.MEDIA_S3_SECRET_ACCESS_KEY!,
          signedUrlTtlSeconds: env.MEDIA_SIGNED_URL_TTL_SECONDS,
        }
      : undefined,
    mediaProvider,
    mediaCleanupRetentionHours: env.MEDIA_CLEANUP_RETENTION_HOURS,
    mediaCleanupBatchSize: env.MEDIA_CLEANUP_BATCH_SIZE,
    mediaCleanupMaxAttempts: env.MEDIA_CLEANUP_MAX_ATTEMPTS,
    ...(env.CRON_SECRET ? { cronSecret: env.CRON_SECRET } : {}),
    cloudinaryMedia: anyCloudinary
      ? {
          cloudName: env.CLOUDINARY_CLOUD_NAME!,
          apiKey: env.CLOUDINARY_API_KEY!,
          apiSecret: env.CLOUDINARY_API_SECRET!,
          pdfFolder: cloudinaryPdfFolder,
          audioFolder: cloudinaryAudioFolder,
          courseBannerFolder: cloudinaryCourseBannerFolder,
          lessonAudioFolder: cloudinaryLessonAudioFolder,
          webContentFolder: cloudinaryWebContentFolder,
          lessonVideoFolder: cloudinaryLessonVideoFolder,
          folderMode: env.CLOUDINARY_FOLDER_MODE!,
          signedUrlTtlSeconds: env.MEDIA_SIGNED_URL_TTL_SECONDS,
        }
      : undefined,
  };
}

function foldersOverlap(first: string, second: string): boolean {
  const left = first.toLowerCase();
  const right = second.toLowerCase();
  return (
    left === right ||
    left.startsWith(`${right}/`) ||
    right.startsWith(`${left}/`)
  );
}
