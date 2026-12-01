import { useLayoutEffect, useEffect, useRef } from 'react'
import { useLocation, useNavigationType, useRoutes, type RouteObject } from 'react-router'
import { PublicHelpPage, PublicNotFoundPage } from './pages'
import {
  ApiCourseCatalogPage,
  ApiCourseDetailPage,
  ApiCoursePreviewPage,
  ApiPublicLandingPage,
} from './api-pages'
import { authRoutes, studentRoutes } from '@/app/auth/routes'

export const publicSiteRoutes: RouteObject[] = [
  { path: '/', element: <ApiPublicLandingPage /> },
  { path: '/courses', element: <ApiCourseCatalogPage /> },
  { path: '/courses/:slug', element: <ApiCourseDetailPage /> },
  { path: '/courses/:slug/preview', element: <ApiCoursePreviewPage /> },
  { path: '/help', element: <PublicHelpPage /> },
]

export const publicNotFoundRoute: RouteObject = { path: '*', element: <PublicNotFoundPage /> }
export const productRoutes: RouteObject[] = [
  ...publicSiteRoutes,
  ...authRoutes,
  ...studentRoutes,
  publicNotFoundRoute,
]

export function ProductRouteEffects() {
  const location = useLocation()
  const navigationType = useNavigationType()
  const positions = useRef(new Map<string, { x: number; y: number }>())
  const firstRender = useRef(true)
  const positionKey = `${location.pathname}${location.search}${location.hash}`

  function readStoredPosition(key: string) {
    try {
      const raw = window.sessionStorage.getItem(`paniverse-scroll:${key}`)
      if (!raw) return undefined
      const value = JSON.parse(raw) as { x?: unknown; y?: unknown }
      return typeof value.x === 'number' && typeof value.y === 'number'
        ? { x: value.x, y: value.y }
        : undefined
    } catch {
      return undefined
    }
  }

  useEffect(() => {
    const previous = window.history.scrollRestoration
    window.history.scrollRestoration = 'manual'
    return () => {
      window.history.scrollRestoration = previous
    }
  }, [])

  useLayoutEffect(() => {
    const savePosition = () => {
      const position = { x: window.scrollX, y: window.scrollY }
      positions.current.set(location.key, position)
      positions.current.set(positionKey, position)
      try {
        window.sessionStorage.setItem(`paniverse-scroll:${positionKey}`, JSON.stringify(position))
      } catch {
        // Scroll restoration remains best-effort when storage is unavailable.
      }
    }
    window.addEventListener('scroll', savePosition, { passive: true })
    return () => {
      savePosition()
      window.removeEventListener('scroll', savePosition)
    }
  }, [location.key, positionKey])

  useLayoutEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }

    if (location.hash) {
      requestAnimationFrame(() => {
        document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView()
      })
      return
    }

    if (navigationType === 'POP') {
      const saved =
        positions.current.get(location.key) ??
        positions.current.get(positionKey) ??
        readStoredPosition(positionKey)
      if (saved) {
        let frame = 0
        let cancelled = false
        const restore = () => {
          if (cancelled) return
          window.scrollTo(saved.x, saved.y)
          frame += 1
          if (frame < 60) {
            requestAnimationFrame(restore)
          }
        }
        window.setTimeout(restore, 0)
        requestAnimationFrame(restore)
        return () => {
          cancelled = true
        }
      }
      return
    }

    window.scrollTo(0, 0)
  }, [location.hash, location.key, location.pathname, navigationType, positionKey])

  return null
}

export function ProductRoutes() {
  const routes = useRoutes(productRoutes)
  return (
    <>
      <ProductRouteEffects />
      {routes}
    </>
  )
}
