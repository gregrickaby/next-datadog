import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const after = vi.fn<(callback: () => Promise<void>) => void>()
vi.mock('next/server.js', () => ({ after }))
vi.mock('server-only', () => ({}))

const active = vi.fn<() => object | null>(() => null)
vi.mock('dd-trace', () => ({
  default: {
    scope: () => ({ active }),
    inject: (_context: unknown, _format: string, record: Record<string, unknown>) => {
      record.dd = { trace_id: '123', span_id: '456' }
    },
  },
}))

const { createLogger, createOnRequestError, errorFields, registerHeartbeat } =
  await import('./server.js')

const production = { NODE_ENV: 'production' }

beforeEach(() => {
  after.mockReset()
  active.mockReset()
  active.mockReturnValue(null)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function stubEnv(env: Record<string, string>) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value)
}

function okFetch() {
  const fetchMock = vi.fn<(...args: unknown[]) => Promise<Response>>(
    async () => new Response(null, { status: 202 }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function bodyOf(fetchMock: ReturnType<typeof okFetch>) {
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
  return { url, init, entry: JSON.parse(init.body as string)[0] }
}

describe('createLogger console fallback', () => {
  it('writes to the console outside production', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetchMock = okFetch()
    const logger = createLogger({ service: 's', apiKey: 'key' })
    logger.debug('a')
    logger.info('b', { x: 1 })
    logger.warn('c')
    logger.error('d')
    expect(info).toHaveBeenCalledWith('a')
    expect(info).toHaveBeenCalledWith('b', { x: 1 })
    expect(warn).toHaveBeenCalledWith('c')
    expect(error).toHaveBeenCalledWith('d')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stays on the console in production without an API key', async () => {
    stubEnv({ ...production, DD_API_KEY: '' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fetchMock = okFetch()
    await createLogger({ service: 's' }).warn('quiet')
    expect(warn).toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('createLogger delivery', () => {
  it('posts to the Logs Intake API and keeps the request alive', async () => {
    stubEnv(production)
    const fetchMock = okFetch()
    const logger = createLogger({ service: 'site', site: 'us5.datadoghq.com', apiKey: 'secret' })
    await logger.error('boom', { digest: 'abc' })
    expect(after).toHaveBeenCalledOnce()
    await after.mock.calls[0]![0]()
    const { url, init, entry } = bodyOf(fetchMock)
    expect(url).toBe('https://http-intake.logs.us5.datadoghq.com/api/v2/logs')
    expect(new Headers(init.headers).get('DD-API-KEY')).toBe('secret')
    expect(entry).toEqual({
      message: 'boom',
      status: 'error',
      service: 'site',
      ddsource: 'nextjs',
      ddtags: 'env:production',
      digest: 'abc',
    })
  })

  it('falls back to the DD_* environment variables', async () => {
    stubEnv({
      ...production,
      DD_API_KEY: 'envkey',
      DD_SERVICE: 'envsvc',
      DD_SITE: 'datadoghq.eu',
      DD_ENV: 'staging',
      DD_VERSION: 'abc123',
    })
    const fetchMock = okFetch()
    after.mockImplementation(() => {
      throw new Error('outside a request')
    })
    await createLogger().info('hi')
    const { url, init, entry } = bodyOf(fetchMock)
    expect(url).toBe('https://http-intake.logs.datadoghq.eu/api/v2/logs')
    expect(new Headers(init.headers).get('DD-API-KEY')).toBe('envkey')
    expect(entry.service).toBe('envsvc')
    expect(entry.ddtags).toBe('env:staging,version:abc123')
  })

  it('defaults the site and env, and omits the version tag when unset', async () => {
    stubEnv({ ...production, DD_API_KEY: 'k', DD_VERSION: '', DD_ENV: '', DD_SITE: '' })
    const fetchMock = okFetch()
    await createLogger({ service: 's' }).info('hi')
    await after.mock.calls[0]![0]()
    const { url, entry } = bodyOf(fetchMock)
    expect(url).toBe('https://http-intake.logs.us5.datadoghq.com/api/v2/logs')
    expect(entry.ddtags).toBe('env:production')
  })

  it('adds the version tag from options', async () => {
    stubEnv(production)
    const fetchMock = okFetch()
    await createLogger({ service: 's', apiKey: 'k', env: 'prod', version: '1.2.3' }).info('hi')
    await after.mock.calls[0]![0]()
    expect(bodyOf(fetchMock).entry.ddtags).toBe('env:prod,version:1.2.3')
  })

  it('does not let caller fields override message, status, service, or ddtags', async () => {
    stubEnv(production)
    const fetchMock = okFetch()
    await createLogger({ service: 'site', apiKey: 'k' }).info('real', {
      message: 'fake',
      status: 'fake',
      service: 'fake',
      ddtags: 'fake',
      ddsource: 'fake',
    })
    await after.mock.calls[0]![0]()
    expect(bodyOf(fetchMock).entry).toMatchObject({
      message: 'real',
      status: 'info',
      service: 'site',
      ddsource: 'nextjs',
      ddtags: 'env:production',
    })
  })

  it('does not let caller fields override trace ids', async () => {
    stubEnv(production)
    const fetchMock = okFetch()
    active.mockReturnValue({ context: () => ({}) })
    await createLogger({ service: 's', apiKey: 'k' }).info('x', {
      dd: { trace_id: 'fake', span_id: 'fake' },
    })
    await after.mock.calls[0]![0]()
    expect(bodyOf(fetchMock).entry.dd).toEqual({ trace_id: '123', span_id: '456' })
  })

  it('passes a timeout signal to fetch', async () => {
    stubEnv(production)
    const fetchMock = okFetch()
    await createLogger({ service: 's', apiKey: 'k' }).info('x')
    await after.mock.calls[0]![0]()
    expect(bodyOf(fetchMock).init.signal).toBeInstanceOf(AbortSignal)
  })

  it('adds trace ids, read before after() runs', async () => {
    stubEnv(production)
    const fetchMock = okFetch()
    active.mockReturnValue({ context: () => ({}) })
    await createLogger({ service: 's', apiKey: 'k' }).info('traced')
    expect(active).toHaveBeenCalledOnce()
    active.mockReturnValue(null)
    await after.mock.calls[0]![0]()
    expect(bodyOf(fetchMock).entry.dd).toEqual({ trace_id: '123', span_id: '456' })
  })

  it('adds no trace fields when nothing is traced', async () => {
    stubEnv(production)
    const fetchMock = okFetch()
    await createLogger({ service: 's', apiKey: 'k' }).info('plain')
    await after.mock.calls[0]![0]()
    expect(bodyOf(fetchMock).entry.dd).toBeUndefined()
  })

  it('returns the delivery when after() throws', async () => {
    stubEnv(production)
    let finish: () => void = () => {}
    const fetchMock = vi.fn<() => Promise<Response>>(
      () => new Promise<Response>((resolve) => (finish = () => resolve(new Response()))),
    )
    vi.stubGlobal('fetch', fetchMock)
    after.mockImplementation(() => {
      throw new Error('outside a request')
    })
    let settled = false
    const pending = createLogger({ service: 's', apiKey: 'k' })
      .info('startup')
      .then(() => (settled = true))
    await Promise.resolve()
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(settled).toBe(false)
    finish()
    await pending
    expect(settled).toBe(true)
  })

  it('swallows fetch failures', async () => {
    stubEnv(production)
    vi.stubGlobal(
      'fetch',
      vi.fn<() => Promise<Response>>().mockRejectedValue(new Error('network down')),
    )
    await createLogger({ service: 's', apiKey: 'k' }).info('hi')
    await expect(after.mock.calls[0]![0]()).resolves.toBeUndefined()
  })
})

describe('errorFields', () => {
  it('returns the message and stack', () => {
    const error = new Error('boom')
    expect(errorFields(error)).toEqual({
      error: { message: 'boom', stack: error.stack, kind: 'Error' },
    })
  })

  it('unwraps an Error cause', () => {
    const error = new Error('fetch failed', { cause: new Error('ECONNREFUSED') })
    expect(errorFields(error).error.message).toBe('fetch failed: ECONNREFUSED')
  })

  it('unwraps a non-Error cause', () => {
    expect(errorFields(new Error('fetch failed', { cause: 'dns' })).error.message).toBe(
      'fetch failed: dns',
    )
  })

  it('stringifies non-Error values', () => {
    expect(errorFields('oops')).toEqual({
      error: { message: 'oops', stack: undefined, kind: undefined },
    })
  })
})

describe('createOnRequestError', () => {
  const request = { path: '/auth?code=abc&state=x', method: 'GET', headers: {} }
  const context = {
    routerKind: 'App Router',
    routePath: '/auth',
    routeType: 'route',
    renderSource: undefined,
    revalidateReason: undefined,
  } as const

  function setup() {
    const logger = {
      debug: vi.fn<() => Promise<void>>(),
      info: vi.fn<() => Promise<void>>(),
      warn: vi.fn<() => Promise<void>>(),
      error: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
    }
    return { logger, onRequestError: createOnRequestError(logger) }
  }

  it('logs the error with the digest and a path without the query string', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    const { logger, onRequestError } = setup()
    const error = Object.assign(new Error('render failed'), { digest: 'd1' })
    await onRequestError(error, request, context)
    expect(logger.error).toHaveBeenCalledWith(
      'render failed',
      expect.objectContaining({
        error: expect.objectContaining({ message: 'render failed', kind: 'Error' }),
        digest: 'd1',
        request: { method: 'GET', path: '/auth' },
        context,
      }),
    )
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('code=abc')
  })

  it('logs a generic message for non-Error values without a digest', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    const { logger, onRequestError } = setup()
    await onRequestError('nope', request, context)
    expect(logger.error).toHaveBeenCalledWith(
      'Unhandled request error',
      expect.objectContaining({ digest: undefined }),
    )
  })

  it('does nothing outside the nodejs runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge')
    const { logger, onRequestError } = setup()
    await onRequestError(new Error('x'), request, context)
    expect(logger.error).not.toHaveBeenCalled()
  })
})

describe('registerHeartbeat', () => {
  const logger = () => ({
    debug: vi.fn<() => Promise<void>>(),
    info: vi.fn<() => Promise<void>>(),
    warn: vi.fn<() => Promise<void>>(),
    error: vi.fn<() => Promise<void>>(),
  })

  function stubInterval() {
    const unref = vi.fn<() => void>()
    const spy = vi
      .spyOn(globalThis, 'setInterval')
      .mockReturnValue({ unref } as unknown as NodeJS.Timeout)
    return { unref, spy }
  }

  it('logs now and on an unref-ed interval', () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    const { unref, spy } = stubInterval()
    const log = logger()
    registerHeartbeat(log, 1000)
    expect(log.info).toHaveBeenCalledWith('Heartbeat')
    expect(unref).toHaveBeenCalledOnce()
    expect(spy.mock.calls[0]![1]).toBe(1000)
    ;(spy.mock.calls[0]![0] as () => void)()
    expect(log.info).toHaveBeenCalledTimes(2)
  })

  it('defaults to 15 minutes', () => {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs')
    const { spy } = stubInterval()
    registerHeartbeat(logger())
    expect(spy.mock.calls[0]![1]).toBe(15 * 60 * 1000)
  })

  it('does nothing outside the nodejs runtime', () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge')
    const spy = vi.spyOn(globalThis, 'setInterval')
    const log = logger()
    registerHeartbeat(log)
    expect(log.info).not.toHaveBeenCalled()
    expect(spy).not.toHaveBeenCalled()
  })
})
