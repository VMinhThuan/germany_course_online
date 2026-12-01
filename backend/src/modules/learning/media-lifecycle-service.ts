import { randomUUID } from "node:crypto";
import type { Logger } from "pino";
import mongoose from "mongoose";
import { MediaAsset } from "../../db/models/index.js";
import { withTransaction } from "../../db/connection.js";
import type { DeleteMediaInput, MediaStorageAdapter } from "./media-storage.js";
import { mediaAssetIsReferenced } from "./media-references.js";

const LEASE_MS = 60_000;
const BASE_BACKOFF_MS = 60_000;
const MAX_BACKOFF_MS = 6 * 60 * 60_000;

export type MediaLifecycleOptions = {
  retentionHours: number;
  batchSize: number;
  maxAttempts: number;
  now?: () => Date;
  logger?: Logger;
};

export type MediaCleanupRunResult = {
  scanned: number;
  deleted: number;
  skippedReferenced: number;
  failed: number;
  retryScheduled: number;
};

type ClaimedAsset = {
  id: mongoose.Types.ObjectId;
  storageKey: string;
  mediaType: string;
  resourceType: "image" | "video" | "raw" | null;
  deliveryType: "upload" | "private" | "authenticated" | null;
  provider: "S3_COMPATIBLE" | "CLOUDINARY";
  attempts: number;
  leaseToken: string;
};

export const cleanupPendingFields = (eligibleAt: Date) => ({
  cleanupStatus: "PENDING" as const,
  cleanupEligibleAt: eligibleAt,
  cleanupNextRetryAt: null,
  cleanupLastError: null,
  cleanupLeaseExpiresAt: null,
  cleanupLeaseToken: null,
});

export const cleanupReferencedFields = () => ({
  cleanupStatus: "NONE" as const,
  cleanupEligibleAt: null,
  cleanupNextRetryAt: null,
  cleanupLastError: null,
  cleanupLeaseExpiresAt: null,
  cleanupLeaseToken: null,
});

export function cleanupEligibleAt(now: Date, retentionHours: number): Date {
  return new Date(now.getTime() + retentionHours * 60 * 60_000);
}

export function cleanupErrorMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : "Unknown provider error.";
  return (
    message.replace(/\s+/g, " ").trim().slice(0, 500) ||
    "Unknown provider error."
  );
}

export function cleanupRetryAt(now: Date, attempt: number): Date {
  const delay = Math.min(
    BASE_BACKOFF_MS * 2 ** Math.max(0, attempt - 1),
    MAX_BACKOFF_MS,
  );
  return new Date(now.getTime() + delay);
}

export async function markMediaAssetReferenced(
  assetId: mongoose.Types.ObjectId,
  session: mongoose.ClientSession,
): Promise<void> {
  await MediaAsset.updateOne(
    { _id: assetId },
    { $set: cleanupReferencedFields() },
    { session },
  );
}

export async function scheduleMediaAssetCleanup(
  assetId: mongoose.Types.ObjectId,
  eligibleAt: Date,
  session: mongoose.ClientSession,
): Promise<void> {
  await MediaAsset.updateOne(
    { _id: assetId },
    { $set: cleanupPendingFields(eligibleAt) },
    { session },
  );
}

export class MediaLifecycleService {
  private readonly now: () => Date;
  private readonly logger: Logger | undefined;

  constructor(
    private readonly storage: MediaStorageAdapter,
    private readonly options: MediaLifecycleOptions,
  ) {
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger;
  }

  async runCleanup(): Promise<MediaCleanupRunResult> {
    const result: MediaCleanupRunResult = {
      scanned: 0,
      deleted: 0,
      skippedReferenced: 0,
      failed: 0,
      retryScheduled: 0,
    };
    const now = this.now();

    for (let index = 0; index < this.options.batchSize; index += 1) {
      const claimed = await this.claimNext(now);
      if (!claimed) break;
      result.scanned += 1;
      if (claimed === "SKIPPED_REFERENCED") {
        result.skippedReferenced += 1;
        continue;
      }

      try {
        const adapter = this.resolveProvider(claimed.provider);
        if (!adapter)
          throw new Error("Media provider is not configured for this asset.");
        const input: DeleteMediaInput = {
          storageKey: claimed.storageKey,
          mediaType: claimed.mediaType,
          resourceType: claimed.resourceType,
          deliveryType: claimed.deliveryType,
        };
        if (adapter.deleteAsset) await adapter.deleteAsset(input);
        else if (adapter.deleteObject)
          await adapter.deleteObject(claimed.storageKey);
        else throw new Error("Media provider does not support deletion.");
        await this.markDeleted(claimed);
        result.deleted += 1;
      } catch (error) {
        const retry = await this.recordFailure(claimed, error);
        result.failed += 1;
        if (retry) result.retryScheduled += 1;
        this.logger?.warn(
          {
            assetId: claimed.id.toString(),
            attempts: claimed.attempts,
            retryScheduled: retry,
            errorType: error instanceof Error ? error.name : "UnknownError",
          },
          "media cleanup failed",
        );
      }
    }
    return result;
  }

  async recordExternalDeleteFailure(
    assetId: mongoose.Types.ObjectId,
    error: unknown,
  ): Promise<void> {
    const current = await MediaAsset.findById(assetId)
      .select("+cleanupLeaseToken")
      .lean();
    if (!current) return;
    const attempts = Number(current.cleanupAttempts ?? 0) + 1;
    await MediaAsset.updateOne(
      { _id: assetId, uploadStatus: "DELETING" },
      {
        $set: {
          cleanupStatus: "FAILED",
          cleanupEligibleAt: current.cleanupEligibleAt ?? this.now(),
          cleanupNextRetryAt:
            attempts < this.options.maxAttempts
              ? cleanupRetryAt(this.now(), attempts)
              : null,
          cleanupLastError: cleanupErrorMessage(error),
          cleanupLeaseExpiresAt: null,
          cleanupLeaseToken: null,
        },
        $inc: { cleanupAttempts: 1 },
      },
    );
  }

  private async claimNext(
    now: Date,
  ): Promise<ClaimedAsset | "SKIPPED_REFERENCED" | null> {
    const candidate = await MediaAsset.findOne({
      deletedAt: null,
      uploadStatus: { $in: ["PENDING", "READY", "DELETING"] },
      cleanupAttempts: { $lt: this.options.maxAttempts },
      $or: [
        {
          cleanupStatus: "PENDING",
          cleanupEligibleAt: { $lte: now },
          $or: [
            { cleanupNextRetryAt: null },
            { cleanupNextRetryAt: { $lte: now } },
          ],
        },
        {
          cleanupStatus: "FAILED",
          cleanupNextRetryAt: { $lte: now },
        },
        {
          cleanupStatus: "PROCESSING",
          cleanupLeaseExpiresAt: { $lte: now },
        },
      ],
    })
      .select(
        "+provider +storageKey +resourceType +deliveryType +cleanupLeaseToken",
      )
      .sort({
        cleanupNextRetryAt: 1,
        cleanupEligibleAt: 1,
        createdAt: 1,
        _id: 1,
      })
      .lean();
    if (!candidate) return null;

    const leaseToken = randomUUID();
    return withTransaction(async (session) => {
      const current = await MediaAsset.findOne({
        _id: candidate._id,
        deletedAt: null,
        uploadStatus: { $in: ["PENDING", "READY", "DELETING"] },
        cleanupAttempts: { $lt: this.options.maxAttempts },
        referenceRevision: candidate.referenceRevision,
      })
        .select(
          "+provider +storageKey +resourceType +deliveryType +cleanupLeaseToken",
        )
        .session(session);
      if (!current) return null;

      if (await mediaAssetIsReferenced(current._id, session)) {
        current.set(cleanupReferencedFields());
        if (current.get("uploadStatus") === "DELETING")
          current.set("uploadStatus", "READY");
        await current.save({ session, validateModifiedOnly: true });
        return "SKIPPED_REFERENCED" as const;
      }

      const attempts = Number(current.get("cleanupAttempts") ?? 0) + 1;
      current.set({
        uploadStatus: "DELETING",
        cleanupStatus: "PROCESSING",
        cleanupAttempts: attempts,
        cleanupLeaseExpiresAt: new Date(now.getTime() + LEASE_MS),
        cleanupLeaseToken: leaseToken,
        cleanupLastError: null,
        referenceRevision: Number(current.get("referenceRevision") ?? 0) + 1,
      });
      await current.save({ session, validateModifiedOnly: true });
      return {
        id: current._id,
        storageKey: String(current.get("storageKey")),
        mediaType: String(current.get("mediaType")),
        resourceType: (current.get("resourceType") ??
          null) as ClaimedAsset["resourceType"],
        deliveryType: (current.get("deliveryType") ??
          null) as ClaimedAsset["deliveryType"],
        provider: String(current.get("provider")) as ClaimedAsset["provider"],
        attempts,
        leaseToken,
      } satisfies ClaimedAsset;
    });
  }

  private async markDeleted(asset: ClaimedAsset): Promise<void> {
    await MediaAsset.updateOne(
      {
        _id: asset.id,
        uploadStatus: "DELETING",
        cleanupStatus: "PROCESSING",
        cleanupLeaseToken: asset.leaseToken,
      },
      {
        $set: {
          uploadStatus: "DELETED",
          deletedAt: this.now(),
          cleanupStatus: "COMPLETED",
          cleanupEligibleAt: null,
          cleanupNextRetryAt: null,
          cleanupLastError: null,
          cleanupLeaseExpiresAt: null,
          cleanupLeaseToken: null,
        },
      },
    );
  }

  private async recordFailure(
    asset: ClaimedAsset,
    error: unknown,
  ): Promise<boolean> {
    const retry = asset.attempts < this.options.maxAttempts;
    await MediaAsset.updateOne(
      {
        _id: asset.id,
        uploadStatus: "DELETING",
        cleanupStatus: "PROCESSING",
        cleanupLeaseToken: asset.leaseToken,
      },
      {
        $set: {
          cleanupStatus: "FAILED",
          cleanupNextRetryAt: retry
            ? cleanupRetryAt(this.now(), asset.attempts)
            : null,
          cleanupLastError: cleanupErrorMessage(error),
          cleanupLeaseExpiresAt: null,
          cleanupLeaseToken: null,
        },
      },
    );
    return retry;
  }

  private resolveProvider(
    provider: ClaimedAsset["provider"],
  ): MediaStorageAdapter | undefined {
    return (
      this.storage.resolve?.(provider) ??
      (this.storage.provider === provider ? this.storage : undefined)
    );
  }
}
