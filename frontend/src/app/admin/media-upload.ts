import { adminRepository } from '@/data/api/admin-repository'
import type { ApiMediaCapabilities } from '@/lib/api/types'

export type AdminMediaType = 'IMAGE' | 'VIDEO' | 'AUDIO' | 'PDF' | 'FILE'
export type AdminMediaUploadStage =
  'preparing' | 'transferring' | 'processing' | 'verifying' | 'complete' | 'failed'

const extensionMime: Record<AdminMediaType, Record<string, string>> = {
  IMAGE: {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
  },
  VIDEO: { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' },
  AUDIO: {
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    mp4: 'audio/mp4',
    wav: 'audio/wav',
    wave: 'audio/wav',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
  },
  PDF: { pdf: 'application/pdf' },
  FILE: {},
}

const MAX_WEB_CONTENT_FILE_BYTES = 100_000_000
const maxBytes: Record<AdminMediaType, number> = {
  IMAGE: 20 * 1024 * 1024,
  // The current Cloudinary browser flow is single-part; >100 MB requires
  // chunked upload and must be added before raising this limit.
  VIDEO: 100 * 1024 * 1024,
  AUDIO: 50 * 1024 * 1024,
  PDF: 40 * 1024 * 1024,
  FILE: MAX_WEB_CONTENT_FILE_BYTES,
}

export function mediaTypeForFile(file: File | null): AdminMediaType | null {
  if (!file) return null
  if (file.type.startsWith('image/')) return 'IMAGE'
  if (file.type.startsWith('video/')) return 'VIDEO'
  if (file.type.startsWith('audio/')) return 'AUDIO'
  if (file.type === 'application/pdf') return 'PDF'
  return null
}

export function mediaMimeTypeForUpload(file: File) {
  if (file.type) return file.type
  const extension = file.name.split('.').at(-1)?.toLowerCase() ?? ''
  for (const mediaType of ['IMAGE', 'VIDEO', 'AUDIO', 'PDF'] as const) {
    const mimeType = extensionMime[mediaType][extension]
    if (mimeType) return mimeType
  }
  return 'application/octet-stream'
}

export function validateAdminMediaFile(file: File, mediaType: AdminMediaType) {
  const extension = file.name.split('.').at(-1)?.toLowerCase() ?? ''
  const expectedMime = extensionMime[mediaType][extension]
  const genericFileIsValid =
    mediaType === 'FILE' &&
    /^[a-z0-9]{1,16}$/.test(extension) &&
    (!file.type || /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(file.type))
  if (mediaType === 'FILE' ? !genericFileIsValid : !expectedMime || expectedMime !== file.type)
    return `Chọn tệp ${mediaTypeLabel(mediaType)} đúng định dạng.`
  if (file.size <= 0) return 'Tệp chưa có nội dung. Hãy chọn tệp khác.'
  if (file.size > maxBytes[mediaType]) {
    const maxSizeMb = mediaType === 'FILE' ? '100' : String(maxBytes[mediaType] / 1024 / 1024)
    return `Tệp ${mediaTypeLabel(mediaType)} vượt quá ${maxSizeMb} MB.`
  }
  return null
}

export function mediaTypeLabel(mediaType: AdminMediaType) {
  return {
    IMAGE: 'ảnh',
    VIDEO: 'video',
    AUDIO: 'âm thanh',
    PDF: 'PDF',
    FILE: 'tệp nội dung',
  }[mediaType]
}

export function mediaAccept(mediaType: AdminMediaType) {
  return mediaAcceptForTypes([mediaType])
}

export function mediaAcceptForTypes(mediaTypes: readonly AdminMediaType[]) {
  if (mediaTypes.includes('FILE')) return '*/*'
  const extensions = mediaTypes.flatMap((mediaType) =>
    Object.keys(extensionMime[mediaType]).map((extension) => `.${extension}`),
  )
  const mimes = mediaTypes.flatMap((mediaType) => Object.values(extensionMime[mediaType]))
  return [...new Set([...mimes, ...extensions])].join(',')
}

export function uploadFolders(
  capabilities: ApiMediaCapabilities | undefined,
  mediaType: AdminMediaType,
) {
  return capabilities?.uploadFoldersByMediaType?.[mediaType] ?? []
}

export function folderRoots(folders: readonly string[]) {
  return folders.filter(
    (folder) => !folders.some((other) => other !== folder && folder.startsWith(`${other}/`)),
  )
}

export function preferredUploadFolder(
  capabilities: ApiMediaCapabilities | undefined,
  mediaType: AdminMediaType,
  preferredEnding?: string,
) {
  const roots = folderRoots(uploadFolders(capabilities, mediaType))
  return (
    roots.find((folder) => folder.split('/').at(-1)?.toLowerCase() === preferredEnding) ??
    roots[0] ??
    ''
  )
}

export type ImageOptimizationOptions = {
  maxDimension?: number
  quality?: number
}

async function optimizeImageForUpload(
  file: File,
  options: ImageOptimizationOptions = {},
): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.type === 'image/svg+xml')
    return file
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file

  const maxDimension = Math.max(1, options.maxDimension ?? 1920)
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  try {
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    if (scale === 1 && file.size <= 1_000_000) return file

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) return file
    context.drawImage(bitmap, 0, 0, width, height)

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, file.type, options.quality ?? 0.86),
    )
    if (!blob || blob.size >= file.size) return file
    return new File([blob], file.name, { type: file.type, lastModified: file.lastModified })
  } finally {
    bitmap.close()
  }
}

export async function uploadAdminMedia(
  file: File,
  mediaType: AdminMediaType,
  visibility: 'PUBLIC' | 'ENROLLED',
  options: {
    assetFolder?: string
    preferredFolderEnding?: string
    imageOptimization?: ImageOptimizationOptions
    onProgress?: (progress: number) => void
    onStage?: (stage: AdminMediaUploadStage) => void
    signal?: AbortSignal
  } = {},
) {
  const fileError = validateAdminMediaFile(file, mediaType)
  if (fileError) throw new Error(fileError)

  options.onStage?.('preparing')
  const uploadFile =
    mediaType === 'IMAGE' ? await optimizeImageForUpload(file, options.imageOptimization) : file

  options.onProgress?.(0)
  const capabilities = await adminRepository.getMediaCapabilities()
  if (!capabilities.supportedMediaTypes.includes(mediaType))
    throw new Error(`Chưa thể tải ${mediaTypeLabel(mediaType)} lên. Hãy thử lại sau.`)
  const assetFolder =
    options.assetFolder ??
    (capabilities.activeProvider === 'CLOUDINARY'
      ? preferredUploadFolder(capabilities, mediaType, options.preferredFolderEnding)
      : '')
  if (capabilities.activeProvider === 'CLOUDINARY' && !assetFolder)
    throw new Error(`Chưa có nơi lưu ${mediaTypeLabel(mediaType)} được thiết lập.`)

  const controller = new AbortController()
  const relayAbort = () => controller.abort(options.signal?.reason)
  if (options.signal?.aborted) relayAbort()
  else options.signal?.addEventListener('abort', relayAbort, { once: true })
  let assetId: string | null = null
  try {
    const intent = await adminRepository.createUploadIntent(
      {
        originalName: file.name,
        mediaType,
        mimeType: mediaMimeTypeForUpload(file),
        fileSize: uploadFile.size,
        visibility,
        ...(assetFolder ? { assetFolder } : {}),
      },
      controller.signal,
    )
    assetId = intent.assetId
    options.onStage?.('transferring')
    await adminRepository.uploadFile(
      intent,
      uploadFile,
      (progress) => options.onProgress?.(progress),
      controller.signal,
    )
    options.onStage?.('processing')
    await adminRepository.completeUpload(intent.assetId)
    options.onStage?.('verifying')
    options.onStage?.('complete')
    return intent.assetId
  } catch (error) {
    options.onStage?.('failed')
    if (assetId) await adminRepository.deleteMedia(assetId).catch(() => undefined)
    throw error
  } finally {
    options.signal?.removeEventListener('abort', relayAbort)
  }
}

export async function uploadAdminMediaBatch(
  files: readonly File[],
  mediaType: AdminMediaType,
  visibility: 'PUBLIC' | 'ENROLLED',
  options: {
    assetFolder?: string
    preferredFolderEnding?: string
    concurrency?: number
    onFileProgress?: (index: number, progress: number) => void
    signal?: AbortSignal
  } = {},
) {
  const results = new Array<string>(files.length)
  let nextIndex = 0
  const concurrency = Math.min(Math.max(1, options.concurrency ?? 3), Math.max(1, files.length))

  async function worker() {
    while (true) {
      const index = nextIndex++
      if (index >= files.length) return
      results[index] = await uploadAdminMedia(files[index]!, mediaType, visibility, {
        ...(options.assetFolder ? { assetFolder: options.assetFolder } : {}),
        ...(options.preferredFolderEnding
          ? { preferredFolderEnding: options.preferredFolderEnding }
          : {}),
        onProgress: (progress) => options.onFileProgress?.(index, progress),
        ...(options.signal ? { signal: options.signal } : {}),
      })
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return results
}
