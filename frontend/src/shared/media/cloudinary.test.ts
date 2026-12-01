import { describe, expect, it } from 'vitest'
import { cloudinaryImageSrcSet, optimizeCloudinaryImageUrl } from './cloudinary'

describe('Cloudinary image delivery helpers', () => {
  const source = 'https://res.cloudinary.com/demo/image/upload/v123/course/banner.jpg'

  it('adds idempotent format, quality, and bounded width transforms to public images', () => {
    const optimized = optimizeCloudinaryImageUrl(source, { width: 640 })
    expect(optimized).toContain('/image/upload/q_auto,f_auto,c_limit,w_640/v123/course/banner.jpg')
    expect(optimizeCloudinaryImageUrl(optimized, { width: 640 })).toBe(optimized)
  })

  it('creates a small responsive source set without changing private URLs', () => {
    expect(cloudinaryImageSrcSet(source, 400)).toContain('w_400/v123')
    expect(cloudinaryImageSrcSet(source, 400)).toContain('w_800/v123')
    expect(cloudinaryImageSrcSet(source, 400)).toContain('400w')
    expect(cloudinaryImageSrcSet(source, 400)).toContain('800w')

    const privateUrl =
      'https://res.cloudinary.com/demo/image/authenticated/s--signature--/v123/course/banner.jpg'
    expect(optimizeCloudinaryImageUrl(privateUrl, { width: 640 })).toBe(privateUrl)
    expect(cloudinaryImageSrcSet(privateUrl, 640)).toBeUndefined()

    const existingTransform = `${source.replace('/upload/', '/upload/q_auto,f_auto,w_640/')}`
    expect(cloudinaryImageSrcSet(existingTransform, 640)).toBeUndefined()
  })
})
