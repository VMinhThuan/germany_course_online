import { publishSessionRevoked } from '@/data/student-demo/session-events'
import type { ApiAuthResult } from './types'

const configuredApiBaseUrl = import.meta.env['VITE_API_BASE_URL']?.trim()

/**
 * Production is intentionally pinned to the same-origin proxy.
 *
 * A stale VITE_API_BASE_URL can remain in a Vercel project's environment after
 * a deployment. If we honor that value in production, login writes the
 * HttpOnly refresh cookie on the backend host while the SPA is served from a
 * different host. The browser can then lose that cookie on reload or reject it
 * depending on its cross-site cookie policy. The frontend rewrite is the
 * canonical production transport, so the cookie stays on the SPA host.
 */
export function resolveApiBaseUrl(configuredBaseUrl: string | undefined, isProduction: boolean) {
  const fallback = '/api/v1'
  const normalized = configuredBaseUrl?.trim()
  return (isProduction ? fallback : normalized || fallback).replace(/\/$/, '')
}

export const API_BASE_URL = resolveApiBaseUrl(configuredApiBaseUrl, import.meta.env.PROD)

export interface ApiErrorDetail {
  path?: string[]
  field?: string
  message?: string
  [key: string]: unknown
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details: ApiErrorDetail[]
  readonly requestId: string | undefined

  constructor(input: {
    message: string
    status: number
    code: string
    details?: ApiErrorDetail[]
    requestId?: string
  }) {
    super(input.message)
    this.name = 'ApiError'
    this.status = input.status
    this.code = input.code
    this.details = input.details ?? []
    this.requestId = input.requestId
  }

  get fieldErrors() {
    return Object.fromEntries(
      this.details.flatMap((detail) => {
        const name = detail.field ?? detail.path?.at(-1)
        return name && detail.message ? [[name, detail.message]] : []
      }),
    )
  }
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body' | 'credentials'> {
  body?: unknown
  auth?: boolean
  credentials?: RequestCredentials
  csrfProtection?: boolean
  idempotencyKey?: string
  timeoutMs?: number
}

interface ApiEnvelope<T> {
  success: true
  data: T
  requestId?: string
}

interface ApiErrorEnvelope {
  success: false
  error?: { code?: string; message?: string; details?: ApiErrorDetail[] }
  requestId?: string
}

let accessToken: string | null = null
let refreshFlight: Promise<ApiAuthResult> | null = null

export function setAccessToken(token: string | null) {
  accessToken = token
}

export function clearAccessToken() {
  accessToken = null
}

export function hasAccessToken() {
  return accessToken !== null
}

function apiUrl(path: string) {
  return `${API_BASE_URL}/${path.replace(/^\/+/, '')}`
}

function toApiError(response: Response, payload: unknown): ApiError {
  const envelope = payload as ApiErrorEnvelope | null
  const error = envelope && typeof envelope === 'object' ? envelope.error : undefined
  return new ApiError({
    status: response.status,
    code: error?.code ?? 'API_ERROR',
    message: error?.message ?? `Yêu cầu thất bại (${response.status}).`,
    details: Array.isArray(error?.details) ? error.details : [],
    ...(envelope?.requestId ? { requestId: envelope.requestId } : {}),
  })
}

async function perform<T>(path: string, options: ApiRequestOptions, token: string | null) {
  const {
    auth: _auth,
    csrfProtection,
    idempotencyKey,
    timeoutMs: _timeoutMs,
    body: requestBody,
    credentials,
    headers: requestHeaders,
    signal: callerSignal,
    ...requestInit
  } = options
  void _auth
  const controller = new AbortController()
  const timeout = setTimeout(
    () => controller.abort(new DOMException('Request timed out', 'TimeoutError')),
    _timeoutMs ?? 15_000,
  )
  const abortFromCaller = () => controller.abort(callerSignal?.reason)
  if (callerSignal?.aborted) abortFromCaller()
  else callerSignal?.addEventListener('abort', abortFromCaller, { once: true })

  const headers = new Headers(requestHeaders)
  headers.set('Accept', 'application/json')
  if (requestBody !== undefined) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (csrfProtection) headers.set('X-CSRF-Protection', '1')
  if (idempotencyKey) headers.set('Idempotency-Key', idempotencyKey)

  try {
    const response = await fetch(apiUrl(path), {
      ...requestInit,
      headers,
      ...(requestBody === undefined ? {} : { body: JSON.stringify(requestBody) }),
      credentials: credentials ?? 'omit',
      signal: controller.signal,
    })
    const payload = response.status === 204 ? null : await response.json().catch(() => null)
    if (!response.ok) throw toApiError(response, payload)
    if (response.status === 204) return undefined as T
    if (
      !payload ||
      typeof payload !== 'object' ||
      !('success' in payload) ||
      !('data' in payload)
    ) {
      throw new ApiError({
        status: response.status,
        code: 'INVALID_API_RESPONSE',
        message: 'Backend trả về dữ liệu không đúng hợp đồng.',
      })
    }
    return (payload as ApiEnvelope<T>).data
  } catch (cause) {
    if (cause instanceof ApiError) throw cause
    if (controller.signal.aborted) {
      const timedOut = !callerSignal?.aborted
      throw new ApiError({
        status: 0,
        code: timedOut ? 'REQUEST_TIMEOUT' : 'REQUEST_ABORTED',
        message: timedOut ? 'Máy chủ phản hồi quá lâu. Hãy thử lại.' : 'Yêu cầu đã bị hủy.',
      })
    }
    throw new ApiError({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Không kết nối được máy chủ. Kiểm tra mạng hoặc cấu hình API rồi thử lại.',
    })
  } finally {
    clearTimeout(timeout)
    callerSignal?.removeEventListener('abort', abortFromCaller)
  }
}

async function refreshAuthResult() {
  if (!refreshFlight) {
    refreshFlight = (async () => {
      const rotateRefreshToken = async () => {
        try {
          const result = await perform<ApiAuthResult>(
            '/auth/refresh',
            {
              method: 'POST',
              auth: false,
              credentials: 'include',
              csrfProtection: true,
              timeoutMs: 12_000,
            },
            null,
          )
          accessToken = result.accessToken
          return result
        } catch (cause) {
          accessToken = null
          if (cause instanceof ApiError && cause.code === 'SESSION_REVOKED') {
            publishSessionRevoked('revoked')
          }
          throw cause
        }
      }

      try {
        // Refresh tokens rotate on every request. Serialize refreshes across tabs so a
        // second tab cannot submit the token that the first tab has just replaced.
        if (typeof navigator !== 'undefined' && navigator.locks) {
          return await navigator.locks.request('paniverse-auth-refresh', rotateRefreshToken)
        }
        return await rotateRefreshToken()
      } finally {
        refreshFlight = null
      }
    })()
  }
  return refreshFlight
}

async function refreshAccessToken() {
  return (await refreshAuthResult()).accessToken
}

export async function restoreAuthResult(): Promise<ApiAuthResult | null> {
  try {
    return await refreshAuthResult()
  } catch (cause) {
    if (cause instanceof ApiError && cause.status === 401 && cause.code !== 'SESSION_REVOKED')
      return null
    throw cause
  }
}

export async function restoreAccessToken() {
  return (await restoreAuthResult())?.accessToken ?? null
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const authenticated = options.auth !== false
  const token = authenticated ? accessToken : null
  try {
    return await perform<T>(path, options, token)
  } catch (cause) {
    if (!(cause instanceof ApiError) || cause.status !== 401 || !authenticated) throw cause
    if (cause.code === 'SESSION_REVOKED') {
      clearAccessToken()
      publishSessionRevoked('revoked')
      throw cause
    }

    const latestToken =
      accessToken !== token
        ? accessToken
        : await refreshAccessToken().catch((refreshError: unknown) => {
            if (refreshError instanceof ApiError && refreshError.code === 'SESSION_REVOKED')
              throw refreshError
            throw refreshError
          })
    if (!latestToken) throw cause
    return perform<T>(path, options, latestToken)
  }
}

const CLOUDINARY_CHUNK_SIZE = 20 * 1024 * 1024

export async function uploadWithProgress(
  instruction: {
    url: string
    method: 'PUT' | 'POST'
    headers?: Record<string, string>
    fields?: Record<string, string>
    chunked?: boolean
  },
  file: File,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
) {
  if (instruction.chunked && file.size > CLOUDINARY_CHUNK_SIZE) {
    await uploadInChunks(instruction, file, onProgress, signal)
    return
  }

  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest()
    const cleanup = () => signal?.removeEventListener('abort', abort)
    const abort = () => request.abort()
    request.open(instruction.method, instruction.url)
    for (const [name, value] of Object.entries(instruction.headers ?? {}))
      request.setRequestHeader(name, value)
    const body = new FormData()
    if (instruction.method === 'POST') {
      for (const [name, value] of Object.entries(instruction.fields ?? {})) body.append(name, value)
      body.append('file', file, file.name)
    }
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
    }
    request.onload = () => {
      cleanup()
      if (request.status >= 200 && request.status < 300) resolve()
      else
        reject(
          new ApiError({
            status: request.status,
            code: 'MEDIA_UPLOAD_FAILED',
            message: 'Nhà cung cấp tệp không xác nhận được lượt tải lên.',
          }),
        )
    }
    request.onerror = () => {
      cleanup()
      reject(
        new ApiError({
          status: 0,
          code: 'MEDIA_UPLOAD_FAILED',
          message: 'Không thể kết nối nhà cung cấp lưu trữ tệp.',
        }),
      )
    }
    request.onabort = () => {
      cleanup()
      reject(
        new ApiError({ status: 0, code: 'REQUEST_ABORTED', message: 'Lượt tải lên đã bị hủy.' }),
      )
    }
    if (signal?.aborted) {
      reject(
        new ApiError({ status: 0, code: 'REQUEST_ABORTED', message: 'Lượt tải lên đã bị hủy.' }),
      )
      return
    }
    signal?.addEventListener('abort', abort, { once: true })
    request.send(instruction.method === 'PUT' ? file : body)
  })
}

async function uploadInChunks(
  instruction: {
    url: string
    method: 'PUT' | 'POST'
    headers?: Record<string, string>
    fields?: Record<string, string>
  },
  file: File,
  onProgress: (percent: number) => void,
  signal?: AbortSignal,
) {
  const uploadId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`

  for (let start = 0; start < file.size; start += CLOUDINARY_CHUNK_SIZE) {
    const end = Math.min(file.size, start + CLOUDINARY_CHUNK_SIZE) - 1
    const chunk = file.slice(start, end + 1)
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await uploadChunk(instruction, chunk, file.name, uploadId, start, end, file.size, signal)
        lastError = undefined
        break
      } catch (error) {
        lastError = error
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt))
      }
    }
    if (lastError) throw lastError
    onProgress(Math.round(((end + 1) / file.size) * 100))
  }
}

function uploadChunk(
  instruction: {
    url: string
    method: 'PUT' | 'POST'
    headers?: Record<string, string>
    fields?: Record<string, string>
  },
  chunk: Blob,
  fileName: string,
  uploadId: string,
  start: number,
  end: number,
  total: number,
  signal?: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest()
    const cleanup = () => signal?.removeEventListener('abort', abort)
    const abort = () => request.abort()
    request.open(instruction.method, instruction.url)
    for (const [name, value] of Object.entries(instruction.headers ?? {}))
      request.setRequestHeader(name, value)
    request.setRequestHeader('X-Unique-Upload-Id', uploadId)
    request.setRequestHeader('Content-Range', `bytes ${start}-${end}/${total}`)
    request.onload = () => {
      cleanup()
      if (request.status >= 200 && request.status < 300) resolve()
      else
        reject(
          new ApiError({
            status: request.status,
            code: 'MEDIA_UPLOAD_FAILED',
            message: 'Nhà cung cấp tệp không xác nhận được phần tải lên.',
          }),
        )
    }
    request.onerror = () => {
      cleanup()
      reject(
        new ApiError({
          status: 0,
          code: 'MEDIA_UPLOAD_FAILED',
          message: 'Không thể kết nối nhà cung cấp tệp.',
        }),
      )
    }
    request.onabort = () => {
      cleanup()
      reject(
        new ApiError({ status: 0, code: 'REQUEST_ABORTED', message: 'Lượt tải lên đã bị hủy.' }),
      )
    }
    if (signal?.aborted) {
      request.abort()
      return
    }
    signal?.addEventListener('abort', abort, { once: true })
    const body = new FormData()
    for (const [name, value] of Object.entries(instruction.fields ?? {})) body.append(name, value)
    body.append('file', chunk, fileName)
    request.send(body)
  })
}
