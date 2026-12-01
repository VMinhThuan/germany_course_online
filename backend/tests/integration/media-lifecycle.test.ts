import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Lesson, MediaAsset } from "../../src/db/models/index.js";
import type {
  DeleteMediaInput,
  MediaStorageAdapter,
} from "../../src/modules/learning/media-storage.js";
import {
  MediaLifecycleService,
  cleanupEligibleAt,
} from "../../src/modules/learning/media-lifecycle-service.js";
import {
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from "../support/test-database.js";

class FakeCleanupStorage implements MediaStorageAdapter {
  readonly provider = "CLOUDINARY" as const;
  readonly deleted: string[] = [];
  shouldFail = false;

  async signRead() {
    return {
      url: "https://media.example.test/read",
      expiresAt: new Date(Date.now() + 60_000),
    };
  }

  async deleteAsset(input: DeleteMediaInput) {
    if (this.shouldFail) throw new Error("Cloudinary unavailable");
    this.deleted.push(input.storageKey);
  }
}

function orphanAsset(overrides: Record<string, unknown> = {}) {
  const id = new mongoose.Types.ObjectId();
  return MediaAsset.create({
    _id: id,
    originalName: "lesson.mp4",
    mediaType: "VIDEO",
    mimeType: "video/mp4",
    fileSize: 100,
    provider: "CLOUDINARY",
    storageKey: `lesson-videos/${id.toString()}`,
    resourceType: "video",
    deliveryType: "authenticated",
    format: "mp4",
    providerAssetId: null,
    durationSeconds: 10,
    uploadedById: null,
    visibility: "ENROLLED",
    uploadStatus: "READY",
    uploadExpiresAt: null,
    cleanupStatus: "PENDING",
    cleanupEligibleAt: new Date(Date.now() - 60_000),
    cleanupAttempts: 0,
    cleanupNextRetryAt: null,
    cleanupLastError: null,
    cleanupLeaseExpiresAt: null,
    cleanupLeaseToken: null,
    deletedAt: null,
    referenceRevision: 0,
    ...overrides,
  });
}

describe("Cloudinary media lifecycle cleanup", () => {
  beforeAll(async () => {
    await startTestDatabase();
  });

  afterAll(async () => {
    await stopTestDatabase();
  });

  beforeEach(async () => {
    await clearTestDatabase();
  });

  it("deletes an expired orphan idempotently and records the completed lifecycle", async () => {
    const storage = new FakeCleanupStorage();
    const service = new MediaLifecycleService(storage, {
      retentionHours: 24,
      batchSize: 10,
      maxAttempts: 3,
    });
    const asset = await orphanAsset();

    expect(await service.runCleanup()).toMatchObject({
      scanned: 1,
      deleted: 1,
    });
    expect(storage.deleted).toEqual([asset.storageKey]);
    expect(await MediaAsset.findById(asset._id).lean()).toMatchObject({
      uploadStatus: "DELETED",
      cleanupStatus: "COMPLETED",
    });
    expect(await service.runCleanup()).toMatchObject({
      scanned: 0,
      deleted: 0,
    });
  });

  it("rechecks references in the cleanup transaction and never deletes a linked lesson video", async () => {
    const storage = new FakeCleanupStorage();
    const service = new MediaLifecycleService(storage, {
      retentionHours: 24,
      batchSize: 10,
      maxAttempts: 3,
    });
    const asset = await orphanAsset();
    await Lesson.create({
      sectionId: new mongoose.Types.ObjectId(),
      title: "Linked lesson",
      description: "",
      content: null,
      video: {
        provider: "CLOUDINARY",
        assetId: asset._id,
        publicId: asset.storageKey,
        resourceType: "video",
        deliveryType: "authenticated",
        format: "mp4",
        bytes: asset.fileSize,
        durationSeconds: asset.durationSeconds ?? null,
        originalFilename: asset.originalName,
      },
      solutionVideo: null,
      lessonType: "LECTURE",
      estimatedMinutes: null,
      countsTowardProgress: true,
      sortOrder: 0,
      status: "DRAFT",
      previewEnabled: true,
      deletedAt: null,
      mediaAssociationRevision: 0,
    });

    expect(await service.runCleanup()).toMatchObject({
      scanned: 1,
      deleted: 0,
      skippedReferenced: 1,
    });
    expect(storage.deleted).toHaveLength(0);
    expect(await MediaAsset.findById(asset._id).lean()).toMatchObject({
      uploadStatus: "READY",
      cleanupStatus: "NONE",
      cleanupEligibleAt: null,
    });
  });

  it("persists exponential retry state and stops after the configured attempt limit", async () => {
    const storage = new FakeCleanupStorage();
    storage.shouldFail = true;
    let now = new Date();
    const service = new MediaLifecycleService(storage, {
      retentionHours: 24,
      batchSize: 10,
      maxAttempts: 2,
      now: () => now,
    });
    const asset = await orphanAsset({
      cleanupEligibleAt: new Date(now.getTime() - 1),
    });

    expect(await service.runCleanup()).toMatchObject({
      scanned: 1,
      failed: 1,
      retryScheduled: 1,
    });
    let current = await MediaAsset.findById(asset._id).lean();
    expect(current?.cleanupAttempts).toBe(1);
    expect(current?.cleanupStatus).toBe("FAILED");
    expect(current?.cleanupNextRetryAt).toBeInstanceOf(Date);
    const firstRetry = current!.cleanupNextRetryAt!.getTime();

    now = new Date(firstRetry + 1);
    expect(await service.runCleanup()).toMatchObject({
      scanned: 1,
      failed: 1,
      retryScheduled: 0,
    });
    current = await MediaAsset.findById(asset._id).lean();
    expect(current?.cleanupAttempts).toBe(2);
    expect(current?.cleanupStatus).toBe("FAILED");
    expect(current?.cleanupNextRetryAt).toBeNull();
    expect(current?.cleanupLastError).toContain("Cloudinary unavailable");
  });

  it("supports the configured retention timestamp for newly released assets", () => {
    const now = new Date("2026-11-30T00:00:00.000Z");
    expect(cleanupEligibleAt(now, 24)).toEqual(
      new Date("2026-12-01T00:00:00.000Z"),
    );
  });
});
