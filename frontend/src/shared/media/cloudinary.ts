export type CloudinaryImageOptions = {
  width?: number
  quality?: string
  crop?: 'limit' | 'fill' | 'fit'
}

const CLOUDINARY_HOST = 'res.cloudinary.com'
const TRANSFORMATION_MARKERS = /^(?:f_|q_|c_|w_|h_|ar_|dpr_|g_|r_|e_|bo_|bg_|fl_|a_)/

function isPublicCloudinaryImageUrl(source: string): boolean {
  try {
    const url = new URL(source)
    const path = url.pathname.split('/').filter(Boolean)
    const uploadIndex = path.indexOf('upload')
    return (
      url.hostname === CLOUDINARY_HOST &&
      url.search === '' &&
      path[uploadIndex - 1] === 'image' &&
      uploadIndex === 2
    )
  } catch {
    return false
  }
}

function clampWidth(width: number | undefined): number | undefined {
  if (!width || !Number.isFinite(width)) return undefined
  return Math.max(1, Math.round(width))
}

function transformation(options: CloudinaryImageOptions): string {
  const parts = [options.quality ?? 'q_auto', 'f_auto', `c_${options.crop ?? 'limit'}`]
  const width = clampWidth(options.width)
  if (width) parts.push(`w_${width}`)
  return parts.join(',')
}

export function optimizeCloudinaryImageUrl(
  source: string,
  options: CloudinaryImageOptions = {},
): string {
  if (!isPublicCloudinaryImageUrl(source)) return source
  const url = new URL(source)
  const path = url.pathname.split('/').filter(Boolean)
  const uploadIndex = path.indexOf('upload')
  const afterUpload = path.slice(uploadIndex + 1)

  // Do not touch an existing transformation. This keeps the helper idempotent
  // and avoids changing a URL whose author already selected exact transforms.
  if (afterUpload[0] && TRANSFORMATION_MARKERS.test(afterUpload[0])) return source

  path.splice(uploadIndex + 1, 0, transformation(options))
  url.pathname = `/${path.join('/')}`
  return url.toString()
}

export function cloudinaryImageSrcSet(
  source: string,
  width: number | undefined,
  options: Omit<CloudinaryImageOptions, 'width'> = {},
): string | undefined {
  if (!isPublicCloudinaryImageUrl(source)) return undefined
  if (optimizeCloudinaryImageUrl(source, options) === source) return undefined
  const target = clampWidth(width)
  if (!target) return undefined
  const widths = [...new Set([target, target * 2])]
  return widths
    .map(
      (candidate) =>
        `${optimizeCloudinaryImageUrl(source, { ...options, width: candidate })} ${candidate}w`,
    )
    .join(', ')
}
