const TOKEN_KEY = 'pm.token'
const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')

/** The address the client is actually calling, for error messages. */
export function apiTarget(): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin
  return `${API_BASE || origin}/api`
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* storage blocked — the app still works for the current tab */
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {}
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`

  let response: Response
  try {
    response = await fetch(`${API_BASE}/api${path}`, {
      method: options.method ?? 'GET',
      headers,
      signal: options.signal,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch {
    throw new ApiError(
      import.meta.env.DEV
        ? `No answer from ${apiTarget()}. Start the API with \`npm run dev:api\` (it listens on port 4000).`
        : `This build could not reach an API at ${apiTarget()}. If the client is hosted separately from the server, rebuild with VITE_API_BASE set to the API URL. If it is not, the server behind this address is not running.`,
      0,
    )
  }

  const text = await response.text()
  let data: unknown = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }

  if (!response.ok) {
    // A static host answers /api/* with its own HTML 404: there is no API at
    // this address at all, which is a different problem from a failing API.
    if (data === null && [404, 405, 501].includes(response.status)) {
      throw new ApiError(
        `No API at ${apiTarget()}: the host answered ${response.status}. ` +
          (import.meta.env.DEV
            ? 'Start the API with `npm run dev:api`.'
            : 'Deploy the container so the API is served from the same origin, or rebuild with VITE_API_BASE pointing at it.'),
        0,
      )
    }
    const message =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed (${response.status})`
    if (response.status === 401) setToken(null)
    throw new ApiError(message, response.status)
  }

  return data as T
}
