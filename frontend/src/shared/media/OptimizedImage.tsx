import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { cn } from '@/shared/ui/cn'
import { cloudinaryImageSrcSet, optimizeCloudinaryImageUrl } from './cloudinary'

export function OptimizedImage({
  src,
  alt,
  width,
  height,
  aspectRatio,
  className,
  loading,
  priority = false,
  sizes,
  srcSet,
  fallback,
  onLoad,
  onError,
}: {
  src: string
  alt: string
  width?: number | string
  height?: number | string
  aspectRatio?: number | string
  className?: string
  loading?: 'eager' | 'lazy'
  priority?: boolean
  sizes?: string
  srcSet?: string
  fallback?: string | ReactNode
  onLoad?: React.ReactEventHandler<HTMLImageElement>
  onError?: React.ReactEventHandler<HTMLImageElement>
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const failed = failedSrc === src
  const renderWidth = typeof width === 'number' ? width : undefined
  const optimizedSrc = useMemo(
    () => optimizeCloudinaryImageUrl(src, renderWidth ? { width: renderWidth } : {}),
    [src, renderWidth],
  )
  const optimizedSrcSet = useMemo(
    () => srcSet ?? cloudinaryImageSrcSet(src, renderWidth),
    [src, srcSet, renderWidth],
  )

  const style: CSSProperties | undefined = aspectRatio
    ? { aspectRatio: typeof aspectRatio === 'number' ? String(aspectRatio) : aspectRatio }
    : undefined

  if (failed && fallback && typeof fallback !== 'string') {
    return (
      <span role="img" aria-label={alt} className={className} style={style}>
        {fallback}
      </span>
    )
  }

  if (failed && !fallback) {
    return (
      <span
        role="img"
        aria-label={alt}
        className={cn('bg-surface-muted', className)}
        style={style}
      />
    )
  }

  const imageSource = failed && typeof fallback === 'string' ? fallback : optimizedSrc
  return (
    <img
      src={imageSource}
      srcSet={failed ? undefined : optimizedSrcSet}
      sizes={failed ? undefined : sizes}
      alt={alt}
      width={width}
      height={height}
      loading={loading ?? (priority ? 'eager' : 'lazy')}
      decoding="async"
      fetchPriority={priority ? 'high' : undefined}
      className={className}
      style={style}
      onLoad={onLoad}
      onError={(event) => {
        if (!failed) setFailedSrc(src)
        onError?.(event)
      }}
    />
  )
}
