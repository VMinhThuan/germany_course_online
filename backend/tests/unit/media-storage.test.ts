import { describe, expect, it, vi } from "vitest";
import { v2 as cloudinary } from "cloudinary";
import { parseEnvironment } from "../../src/config/env.js";
import {
  CloudinaryMediaStorage,
  createMediaStorageAdapter,
  matchesImageSignature,
  S3CompatibleMediaStorage,
  UnconfiguredMediaStorage,
} from "../../src/modules/learning/media-storage.js";

const cloudinaryTestConfig = {
  cloudName: "cloud-test-123",
  apiKey: "test-api-key",
  apiSecret: "test-only-cloudinary-secret",
  pdfFolder: "lesson-pdf",
  audioFolder: "quiz-audio",
  courseBannerFolder: "course-banner",
  lessonAudioFolder: "lesson-audio",
  lessonVideoFolder: "lesson-videos",
  folderMode: "dynamic" as const,
  signedUrlTtlSeconds: 180,
};

const baseEnvironment = {
  NODE_ENV: "test",
  MONGODB_URI: "mongodb://127.0.0.1:27017",
  MONGODB_DB_NAME: "paniverse_test",
  JWT_ACCESS_SECRET: "test-only-signing-secret-at-least-32-chars",
  JWT_ISSUER: "https://api.test.invalid",
  JWT_AUDIENCE: "test-client",
  APP_ORIGINS: "http://localhost:5173",
};

describe("learning media storage adapters", () => {
  it("rejects MIME-spoofed, truncated, and structurally incomplete image bytes", () => {
    const png = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    expect(matchesImageSignature("image/png", png)).toBe(true);
    expect(matchesImageSignature("image/png", png.subarray(0, 16))).toBe(false);
    expect(matchesImageSignature("image/jpeg", png)).toBe(false);
    expect(
      matchesImageSignature(
        "image/webp",
        Uint8Array.from([
          0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
        ]),
      ),
    ).toBe(false);
  });

  it("signs a private S3-compatible GET URL with the configured TTL and response headers", async () => {
    const storage = new S3CompatibleMediaStorage({
      endpoint: "https://objects.example.test",
      bucket: "private-course-media",
      region: "us-east-1",
      accessKeyId: "TESTACCESSKEY",
      secretAccessKey: "test-secret-key-not-used-outside-signing",
      signedUrlTtlSeconds: 240,
    });
    try {
      const signed = await storage.signRead({
        storageKey: "course/lesson answer.pdf",
        mimeType: "application/pdf",
      });
      const url = new URL(signed.url);
      expect(url.origin).toBe("https://objects.example.test");
      expect(url.pathname).toContain("private-course-media");
      expect(decodeURIComponent(url.pathname)).toContain(
        "course/lesson answer.pdf",
      );
      expect(url.searchParams.get("X-Amz-Expires")).toBe("240");
      expect(url.searchParams.get("response-content-type")).toBe(
        "application/pdf",
      );
      expect(url.searchParams.get("response-cache-control")).toBe(
        "private, no-store",
      );
      expect(signed.expiresAt.getTime()).toBeGreaterThan(Date.now());
      expect(signed.url).not.toContain(
        "test-secret-key-not-used-outside-signing",
      );
    } finally {
      storage.destroy();
    }
  });

  it("returns an explicit unavailable error when unconfigured or given an invalid object key", async () => {
    await expect(
      new UnconfiguredMediaStorage().signRead({
        storageKey: "private/file.pdf",
        mimeType: "application/pdf",
      }),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: "MEDIA_STORAGE_UNAVAILABLE",
    });

    const storage = new S3CompatibleMediaStorage({
      endpoint: "https://objects.example.test",
      bucket: "private-course-media",
      region: "us-east-1",
      accessKeyId: "TESTACCESSKEY",
      secretAccessKey: "test-secret-key-not-used-outside-signing",
      signedUrlTtlSeconds: 300,
    });
    try {
      await expect(
        storage.signRead({
          storageKey: " private/file.pdf",
          mimeType: "application/pdf",
        }),
      ).rejects.toMatchObject({
        statusCode: 503,
        code: "MEDIA_STORAGE_UNAVAILABLE",
      });
    } finally {
      storage.destroy();
    }
  });

  it("creates a signed Cloudinary multipart intent with stable private identity", async () => {
    const now = new Date("2026-11-04T00:00:00.500Z");
    const storage = new CloudinaryMediaStorage(cloudinaryTestConfig, () => now);
    const intent = await storage.createUpload({
      storageKey: "lesson-pdf/65aabbccddeeff0011223344",
      mimeType: "application/pdf",
      fileSize: 1024,
      expiresInSeconds: 600,
      mediaType: "PDF",
      resourceType: "image",
      deliveryType: "authenticated",
      assetFolder: "lesson-pdf",
    });

    expect(intent).toMatchObject({ provider: "CLOUDINARY", method: "POST" });
    expect(intent.url).toBe(
      "https://api.cloudinary.com/v1_1/cloud-test-123/image/upload",
    );
    expect(intent.fields).toMatchObject({
      public_id: "lesson-pdf/65aabbccddeeff0011223344",
      type: "authenticated",
      overwrite: "false",
      asset_folder: "lesson-pdf",
      api_key: cloudinaryTestConfig.apiKey,
    });
    const fields = intent.fields!;
    expect(fields.signature).toBe(
      cloudinary.utils.api_sign_request(
        {
          timestamp: Number(fields.timestamp),
          public_id: fields.public_id,
          type: fields.type,
          overwrite: false,
          asset_folder: fields.asset_folder,
        },
        cloudinaryTestConfig.apiSecret,
      ),
    );
    expect(intent.expiresAt.toISOString()).toBe("2026-11-04T01:00:00.000Z");
    expect(JSON.stringify(intent)).not.toContain(
      cloudinaryTestConfig.apiSecret,
    );
  });

  it("keeps payment proofs in the dedicated authenticated Cloudinary folder", async () => {
    const now = new Date("2026-11-04T00:00:00.500Z");
    const storage = new CloudinaryMediaStorage(cloudinaryTestConfig, () => now);
    const storageKey = storage.createStorageKey(
      "IMAGE",
      "proof-123",
      "payment-proofs",
    );
    expect(storageKey).toBe("payment-proofs/proof-123");

    const intent = await storage.createUpload({
      storageKey,
      mimeType: "image/png",
      fileSize: 5 * 1024 * 1024,
      expiresInSeconds: 600,
      mediaType: "IMAGE",
      resourceType: "image",
      deliveryType: "authenticated",
      assetFolder: "payment-proofs",
    });
    expect(intent).toMatchObject({ provider: "CLOUDINARY", method: "POST" });
    expect(intent.fields).toMatchObject({
      public_id: storageKey,
      asset_folder: "payment-proofs",
      type: "authenticated",
    });

    const signed = await storage.signRead({
      storageKey,
      mimeType: "image/png",
      mediaType: "IMAGE",
      assetFolder: "payment-proofs",
      resourceType: "image",
      deliveryType: "authenticated",
      format: "png",
    });
    expect(new URL(signed.url).hostname).toBe("api.cloudinary.com");
    expect(new URL(signed.url).searchParams.get("expires_at")).toBe(
      String(Math.floor(signed.expiresAt.getTime() / 1000)),
    );
  });

  it("uses Cloudinary video delivery for protected lesson-video uploads", async () => {
    const now = new Date("2026-11-04T00:00:00.500Z");
    const storage = new CloudinaryMediaStorage(cloudinaryTestConfig, () => now);
    const storageKey = storage.createStorageKey("VIDEO", "video-123");

    const intent = await storage.createUpload({
      storageKey,
      mimeType: "video/mp4",
      fileSize: 1024,
      expiresInSeconds: 600,
      mediaType: "VIDEO",
      resourceType: "video",
      deliveryType: "authenticated",
      assetFolder: "lesson-videos",
    });

    expect(storageKey).toBe("lesson-videos/video-123");
    expect(intent.url).toBe(
      "https://api.cloudinary.com/v1_1/cloud-test-123/video/upload",
    );
    expect(intent.fields).toMatchObject({
      public_id: storageKey,
      asset_folder: "lesson-videos",
      type: "authenticated",
      overwrite: "false",
    });

    const signed = await storage.signRead({
      storageKey,
      mimeType: "video/mp4",
      mediaType: "VIDEO",
      resourceType: "video",
      deliveryType: "authenticated",
      format: "mp4",
    });
    expect(new URL(signed.url).hostname).toBe("api.cloudinary.com");
    expect(new URL(signed.url).searchParams.get("expires_at")).toBe(
      String(Math.floor(signed.expiresAt.getTime() / 1000)),
    );
  });

  it("does not confuse audio/mp4 with video/mp4 during Cloudinary verification", async () => {
    const storage = new CloudinaryMediaStorage(cloudinaryTestConfig);
    const resource = vi.spyOn(cloudinary.api, "resource").mockResolvedValue({
      public_id: "lesson-audio/audio-123",
      resource_type: "video",
      type: "authenticated",
      bytes: 1024,
      format: "mp4",
      duration: 4.2,
    } as never);
    try {
      await expect(
        storage.verifyUpload({
          storageKey: "lesson-audio/audio-123",
          mimeType: "audio/mp4",
          fileSize: 1024,
          mediaType: "AUDIO",
          resourceType: "video",
          deliveryType: "authenticated",
        }),
      ).resolves.toMatchObject({ format: "mp4", durationSeconds: 4.2 });
    } finally {
      resource.mockRestore();
    }
  });

  it("lists configured Cloudinary folders and keeps selected destinations inside their root", async () => {
    const storage = new CloudinaryMediaStorage(cloudinaryTestConfig);
    const folders = vi.spyOn(cloudinary.api, "sub_folders").mockResolvedValue({
      folders: [{ path: "lesson-pdf/lektion-1" }, { path: "outside-folder" }],
    } as never);
    try {
      await expect(storage.listUploadFolders("PDF")).resolves.toEqual([
        "lesson-pdf",
        "lesson-pdf/lektion-1",
      ]);
      expect(
        storage.createStorageKey("PDF", "unique-id", "lesson-pdf/lektion-1"),
      ).toBe("lesson-pdf/lektion-1/unique-id");
      expect(() =>
        storage.createStorageKey("PDF", "unique-id", "outside-folder"),
      ).toThrow();

      const intent = await storage.createUpload({
        storageKey: "lesson-pdf/lektion-1/65aabbccddeeff0011223344",
        mimeType: "application/pdf",
        fileSize: 1024,
        expiresInSeconds: 600,
        mediaType: "PDF",
        resourceType: "image",
        deliveryType: "authenticated",
        assetFolder: "lesson-pdf/lektion-1",
      });
      expect(intent.fields).toMatchObject({
        public_id: "lesson-pdf/lektion-1/65aabbccddeeff0011223344",
        asset_folder: "lesson-pdf/lektion-1",
      });
      await expect(
        storage.createUpload({
          storageKey: "outside-folder/65aabbccddeeff0011223344",
          mimeType: "application/pdf",
          fileSize: 1024,
          expiresInSeconds: 600,
          mediaType: "PDF",
          resourceType: "image",
          deliveryType: "authenticated",
          assetFolder: "outside-folder",
        }),
      ).rejects.toMatchObject({ code: "MEDIA_TYPE_UNSUPPORTED" });
    } finally {
      folders.mockRestore();
    }
  });

  it("supports the banner image folder and the separate lesson audio folder", async () => {
    const storage = new CloudinaryMediaStorage(cloudinaryTestConfig);
    const folders = vi.spyOn(cloudinary.api, "sub_folders").mockResolvedValue({
      folders: [
        { path: "lesson-audio/unit-1" },
        { path: "course-banner/featured" },
        { path: "outside-folder" },
      ],
    } as never);
    try {
      await expect(storage.listUploadFolders("IMAGE")).resolves.toContain(
        "course-banner/featured",
      );
      await expect(storage.listUploadFolders("AUDIO")).resolves.toEqual(
        expect.arrayContaining([
          "quiz-audio",
          "lesson-audio",
          "lesson-audio/unit-1",
        ]),
      );
      expect(
        storage.createStorageKey("AUDIO", "audio-id", "lesson-audio/unit-1"),
      ).toBe("lesson-audio/unit-1/audio-id");
      expect(() =>
        storage.createStorageKey("AUDIO", "audio-id", "course-banner"),
      ).toThrow();

      const imageIntent = await storage.createUpload({
        storageKey: "course-banner/featured/banner-id",
        mimeType: "image/webp",
        fileSize: 2048,
        expiresInSeconds: 600,
        mediaType: "IMAGE",
        resourceType: "image",
        deliveryType: "authenticated",
        assetFolder: "course-banner/featured",
      });
      expect(imageIntent.url).toContain("/image/upload");
      expect(imageIntent.fields).toMatchObject({
        public_id: "course-banner/featured/banner-id",
        asset_folder: "course-banner/featured",
      });
      await expect(
        storage.createUpload({
          storageKey: "course-banner/banner-id",
          mimeType: "image/png",
          fileSize: 2048,
          expiresInSeconds: 600,
          mediaType: "IMAGE",
          resourceType: "image",
          deliveryType: "authenticated",
          assetFolder: "lesson-audio",
        }),
      ).rejects.toMatchObject({ code: "MEDIA_TYPE_UNSUPPORTED" });
    } finally {
      folders.mockRestore();
    }
  });

  it("switches Cloudinary accounts without changing canonical IDs and keeps provider routing available", async () => {
    const createAccountAdapter = (cloudName: string, apiKey: string) =>
      createMediaStorageAdapter(
        parseEnvironment({
          ...baseEnvironment,
          MEDIA_PROVIDER: "CLOUDINARY",
          CLOUDINARY_CLOUD_NAME: cloudName,
          CLOUDINARY_API_KEY: apiKey,
          CLOUDINARY_API_SECRET: `test-secret-${cloudName}`,
          CLOUDINARY_FOLDER_MODE: "dynamic",
        }),
      );
    const source = createAccountAdapter("source-cloud-test", "source-key");
    const target = createAccountAdapter("target-cloud-test", "target-key");
    const input = {
      storageKey: "lesson-pdf/65aabbccddeeff0011223344",
      mimeType: "application/pdf",
      fileSize: 1024,
      expiresInSeconds: 600,
      mediaType: "PDF",
      resourceType: "image" as const,
      deliveryType: "authenticated" as const,
      assetFolder: "lesson-pdf",
    };

    const sourceIntent = await source.createUpload!(input);
    const targetIntent = await target.createUpload!(input);

    expect(source.provider).toBe("CLOUDINARY");
    expect(target.provider).toBe("CLOUDINARY");
    expect(source.resolve?.("CLOUDINARY")).toBeDefined();
    expect(target.resolve?.("CLOUDINARY")).toBeDefined();
    expect(sourceIntent.url).toContain("source-cloud-test");
    expect(targetIntent.url).toContain("target-cloud-test");
    expect(sourceIntent.fields?.public_id).toBe(input.storageKey);
    expect(targetIntent.fields?.public_id).toBe(input.storageKey);
    expect(sourceIntent.fields?.api_key).toBe("source-key");
    expect(targetIntent.fields?.api_key).toBe("target-key");
    expect(targetIntent.fields?.signature).not.toBe(
      sourceIntent.fields?.signature,
    );
  });

  it("returns an expiring authenticated Cloudinary read URL using only the selected media type", async () => {
    const now = new Date("2026-11-04T00:00:00.000Z");
    const storage = new CloudinaryMediaStorage(cloudinaryTestConfig, () => now);
    const signed = await storage.signRead({
      storageKey: "lesson-pdf/65aabbccddeeff0011223344",
      mimeType: "application/pdf",
      mediaType: "PDF",
      resourceType: "image",
      deliveryType: "authenticated",
      format: "pdf",
    });
    const url = new URL(signed.url);
    expect(signed.expiresAt.toISOString()).toBe("2026-11-04T00:03:00.000Z");
    expect(url.hostname).toBe("api.cloudinary.com");
    expect(url.searchParams.get("expires_at")).toBe(
      String(Math.floor(signed.expiresAt.getTime() / 1000)),
    );
    expect(url.searchParams.get("api_key")).toBe(cloudinaryTestConfig.apiKey);
    expect(signed.url).not.toContain(cloudinaryTestConfig.apiSecret);
    await expect(
      storage.signRead({
        storageKey: "lesson-pdf/65aabbccddeeff0011223344",
        mimeType: "application/pdf",
        mediaType: "PDF",
        resourceType: "video",
        deliveryType: "authenticated",
        format: "pdf",
      }),
    ).rejects.toMatchObject({ code: "MEDIA_STORAGE_UNAVAILABLE" });
  });

  it("confirms Cloudinary resource type, authenticated delivery, size, and exact format", async () => {
    const storage = new CloudinaryMediaStorage(cloudinaryTestConfig);
    const resource = vi.spyOn(cloudinary.api, "resource").mockResolvedValue({
      public_id: "lesson-pdf/65aabbccddeeff0011223344",
      resource_type: "image",
      type: "authenticated",
      format: "pdf",
      bytes: 1024,
      asset_id: "provider-id-not-returned",
    } as never);
    try {
      const metadata = await storage.verifyUpload({
        storageKey: "lesson-pdf/65aabbccddeeff0011223344",
        mimeType: "application/pdf",
        fileSize: 1024,
        mediaType: "PDF",
        resourceType: "image",
        deliveryType: "authenticated",
      });
      expect(metadata).toMatchObject({
        contentLength: 1024,
        contentType: "application/pdf",
        resourceType: "image",
        deliveryType: "authenticated",
        format: "pdf",
      });
      expect(metadata).not.toHaveProperty("asset_id");
      await expect(
        storage.verifyUpload({
          storageKey: "lesson-pdf/65aabbccddeeff0011223344",
          mimeType: "image/png",
          fileSize: 1024,
          mediaType: "PDF",
          resourceType: "image",
          deliveryType: "authenticated",
        }),
      ).rejects.toMatchObject({ code: "UPLOAD_METADATA_MISMATCH" });
    } finally {
      resource.mockRestore();
    }
  });
});
