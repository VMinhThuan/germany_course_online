import type mongoose from "mongoose";
import {
  Course,
  ExerciseAsset,
  Lesson,
  LessonAsset,
  Order,
  PaymentConfirmation,
  SiteSettings,
  User,
} from "../../db/models/index.js";

/**
 * Media references are kept in several bounded collections rather than in a
 * single generic join table. Cleanup must check all of them immediately
 * before deleting a provider object.
 */
export async function mediaAssetIsReferenced(
  assetId: mongoose.Types.ObjectId,
  session?: mongoose.ClientSession,
): Promise<boolean> {
  const queries = [
    Course.exists({
      $or: [
        { thumbnailAssetId: assetId },
        { bannerAssetId: assetId },
        { introVideoAssetId: assetId },
      ],
    }),
    User.exists({ avatarAssetId: assetId }),
    SiteSettings.exists({
      $or: [{ logoAssetId: assetId }, { heroAssetId: assetId }],
    }),
    Lesson.exists({
      $or: [{ "video.assetId": assetId }, { "solutionVideo.assetId": assetId }],
      deletedAt: null,
    }),
    LessonAsset.exists({ assetId }),
    ExerciseAsset.exists({ assetId }),
    Order.exists({ paymentProofAssetId: assetId }),
    PaymentConfirmation.exists({ paymentProofAssetId: assetId }),
  ];
  const results = await Promise.all(
    queries.map((query) => (session ? query.session(session) : query)),
  );
  return results.some(Boolean);
}
