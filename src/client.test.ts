import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { logsContext, logsInit, nextjsPlugin, onRouterTransitionStart, rumContext, rumInit } =
  vi.hoisted(() => ({
    logsContext: vi.fn<(key: string, value: unknown) => void>(),
    logsInit: vi.fn<(options: unknown) => void>(),
    nextjsPlugin: vi.fn<() => object>(() => ({ name: 'nextjs' })),
    onRouterTransitionStart: vi.fn<() => void>(),
    rumContext: vi.fn<(key: string, value: unknown) => void>(),
    rumInit: vi.fn<(options: unknown) => void>(),
  }))

vi.mock('@datadog/browser-logs', () => ({
  datadogLogs: { init: logsInit, setGlobalContextProperty: logsContext },
}))
vi.mock('@datadog/browser-rum-slim', () => ({
  datadogRum: { init: rumInit, setGlobalContextProperty: rumContext },
}))
vi.mock('@datadog/browser-rum-nextjs', () => ({ nextjsPlugin, onRouterTransitionStart }))

const {
  initDatadog,
  isBlockedTracker,
  isBot,
  isCancelledPrefetch,
  isIntervention,
  isResizeObserverLoop,
  isThirdPartyError,
  onRouterTransitionStart: reExported,
} = await import('./client.js')

interface RumOptions {
  beforeSend: (event: {
    type: string
    error?: {
      message?: string
      source?: string
      stack?: string
      resource?: { status_code?: number; url?: string }
    }
  }) => boolean
  plugins: unknown[]
  version?: string
}

interface LogsOptions {
  beforeSend: (log: {
    status?: string
    message?: string
    origin?: string
    error?: { stack?: string }
    http?: { status_code?: number; url?: string }
  }) => boolean
}

const CONFIGURED = {
  applicationId: 'app-id',
  clientToken: 'client-token',
  site: 'us5.datadoghq.com',
  service: 'example',
  env: 'production',
  version: 'abc123',
}

function stubBrowser(hostname = 'example.com', pathname = '/') {
  vi.stubGlobal('location', {
    hostname,
    pathname,
    origin: `https://${hostname}`,
    href: `https://${hostname}${pathname}`,
  })
  vi.stubGlobal('navigator', { webdriver: false, userAgent: 'Mozilla/5.0 (Macintosh) Safari/605' })
}

beforeEach(() => {
  stubBrowser()
})

afterEach(() => {
  vi.unstubAllGlobals()
  logsContext.mockReset()
  logsInit.mockReset()
  nextjsPlugin.mockClear()
  rumContext.mockReset()
  rumInit.mockReset()
})

describe('initDatadog', () => {
  it('stays off when skip returns true', () => {
    initDatadog({ ...CONFIGURED, skip: () => true })
    expect(rumInit).not.toHaveBeenCalled()
    expect(logsInit).not.toHaveBeenCalled()
  })

  it('starts when skip returns false', () => {
    initDatadog({ ...CONFIGURED, skip: () => false })
    expect(rumInit).toHaveBeenCalledOnce()
    expect(logsInit).toHaveBeenCalledOnce()
  })

  it('sets each context value on RUM and logs', () => {
    initDatadog({ ...CONFIGURED, context: { station: 'kiss961', tier: 2 } })
    expect(rumContext).toHaveBeenCalledWith('station', 'kiss961')
    expect(rumContext).toHaveBeenCalledWith('tier', 2)
    expect(logsContext).toHaveBeenCalledWith('station', 'kiss961')
    expect(logsContext).toHaveBeenCalledWith('tier', 2)
  })

  it('skips undefined context values', () => {
    initDatadog({ ...CONFIGURED, context: { station: undefined } })
    expect(rumInit).toHaveBeenCalledOnce()
    expect(rumContext).not.toHaveBeenCalled()
    expect(logsContext).not.toHaveBeenCalled()
  })

  it('stays off for a bot', () => {
    vi.stubGlobal('navigator', { webdriver: true, userAgent: 'Mozilla/5.0' })
    initDatadog(CONFIGURED)
    expect(rumInit).not.toHaveBeenCalled()
    expect(logsInit).not.toHaveBeenCalled()
  })

  it.each([
    { ...CONFIGURED, applicationId: '' },
    { ...CONFIGURED, clientToken: '' },
    { ...CONFIGURED, applicationId: undefined },
    { ...CONFIGURED, clientToken: undefined },
  ])('stays off without an application ID and client token', (options) => {
    initDatadog(options)
    expect(rumInit).not.toHaveBeenCalled()
    expect(logsInit).not.toHaveBeenCalled()
  })

  it('traces only same-origin requests', () => {
    initDatadog(CONFIGURED)
    const rum = rumInit.mock.calls[0]![0] as { allowedTracingUrls: ((url: string) => boolean)[] }
    expect(rum.allowedTracingUrls[0]!('https://example.com/news/')).toBe(true)
    expect(rum.allowedTracingUrls[0]!('https://other.example/')).toBe(false)
    expect(rum.allowedTracingUrls[0]!('https://example.com.example.net/')).toBe(false)
    expect(rum.allowedTracingUrls[0]!('/news/')).toBe(true)
  })

  it('initializes RUM and logs with the deploy version', () => {
    initDatadog(CONFIGURED)
    expect(rumInit).toHaveBeenCalledOnce()
    expect(logsInit).toHaveBeenCalledOnce()

    const rum = rumInit.mock.calls[0]![0] as RumOptions
    expect(rum).toMatchObject({
      applicationId: 'app-id',
      clientToken: 'client-token',
      service: 'example',
      env: 'production',
      sessionSampleRate: 100,
      trackResources: false,
      trackUserInteractions: true,
      trackLongTasks: true,
      defaultPrivacyLevel: 'mask-user-input',
      traceSampleRate: 100,
      version: 'abc123',
    })
    expect(rum.plugins).toEqual([{ name: 'nextjs' }])
    expect(logsInit.mock.calls[0]![0]).toMatchObject({ forwardErrorsToLogs: true })
  })

  it('leaves the version undefined when it is empty', () => {
    initDatadog({ ...CONFIGURED, version: '' })
    expect((rumInit.mock.calls[0]![0] as RumOptions).version).toBeUndefined()
  })

  it('drops console errors from RUM, which the error boundaries already report', () => {
    initDatadog(CONFIGURED)
    const { beforeSend } = rumInit.mock.calls[0]![0] as RumOptions
    expect(beforeSend({ type: 'error', error: { source: 'console', message: 'x' } })).toBe(false)
    expect(beforeSend({ type: 'error', error: { source: 'custom', message: 'x' } })).toBe(true)
  })

  it('drops cancelled RSC prefetches from RUM', () => {
    initDatadog(CONFIGURED)
    const { beforeSend } = rumInit.mock.calls[0]![0] as RumOptions
    const cancelled = {
      type: 'error',
      error: { resource: { status_code: 0, url: 'https://example.com/blog?a=1&_rsc=xyz' } },
    }
    expect(beforeSend(cancelled)).toBe(false)
    expect(beforeSend({ type: 'error', error: { resource: { status_code: 500 } } })).toBe(true)
    expect(beforeSend({ type: 'error', error: {} })).toBe(true)
    expect(beforeSend({ type: 'view' })).toBe(true)
  })

  it('drops cancelled RSC prefetches from browser logs', () => {
    initDatadog(CONFIGURED)
    const { beforeSend } = logsInit.mock.calls[0]![0] as LogsOptions
    expect(beforeSend({ status: 'error', http: { status_code: 0, url: '/blog?_rsc=xyz' } })).toBe(
      false,
    )
    expect(beforeSend({ status: 'error', http: { status_code: 500 } })).toBe(true)
    expect(beforeSend({ status: 'error' })).toBe(true)
    expect(beforeSend({ status: 'info' })).toBe(true)
  })

  it('drops blocked analytics beacons from browser logs, keeps other status 0 errors', () => {
    initDatadog(CONFIGURED)
    const { beforeSend } = logsInit.mock.calls[0]![0] as LogsOptions
    const failed = (url: string) => ({
      status: 'error',
      origin: 'network',
      http: { status_code: 0, url },
    })
    expect(beforeSend(failed('https://www.google-analytics.com/g/collect?v=2'))).toBe(false)
    expect(beforeSend(failed('https://example.com/api/entries/'))).toBe(true)
    expect(beforeSend(failed('/api/entries/'))).toBe(true)
  })

  it('drops the ResizeObserver loop notice from RUM and browser logs', () => {
    initDatadog(CONFIGURED)
    const rum = (rumInit.mock.calls[0]![0] as RumOptions).beforeSend
    const logs = (logsInit.mock.calls[0]![0] as LogsOptions).beforeSend
    const message = 'ResizeObserver loop completed with undelivered notifications.'
    expect(rum({ type: 'error', error: { message } })).toBe(false)
    expect(rum({ type: 'error', error: { message: 'TypeError: x is undefined' } })).toBe(true)
    expect(logs({ status: 'error', message: `Uncaught "${message}"` })).toBe(false)
    expect(logs({ status: 'info', message })).toBe(true)
    expect(logs({ status: 'error', message: 'Failed to load chunk' })).toBe(true)
  })

  it('drops third-party script errors and interventions, keeps first-party and CSP reports', () => {
    initDatadog(CONFIGURED)
    const rum = (rumInit.mock.calls[0]![0] as RumOptions).beforeSend
    const logs = (logsInit.mock.calls[0]![0] as LogsOptions).beforeSend
    const own = 'Error: x\n  at f (https://example.com/_next/a.js:1:2)'
    const foreign = 'Error: x\n  at f (https://ads.example/x.js:1:2)'
    expect(rum({ type: 'error', error: { source: 'source', stack: own } })).toBe(true)
    expect(rum({ type: 'error', error: { source: 'source', stack: foreign } })).toBe(false)
    expect(rum({ type: 'error', error: { source: 'report', message: 'intervention: x' } })).toBe(
      false,
    )
    expect(rum({ type: 'error', error: { source: 'report', message: 'csp_violation: x' } })).toBe(
      true,
    )
    expect(logs({ status: 'error', origin: 'source', error: { stack: own } })).toBe(true)
    expect(logs({ status: 'error', origin: 'source', error: { stack: foreign } })).toBe(false)
    expect(logs({ status: 'error', origin: 'report', message: 'intervention: x' })).toBe(false)
    expect(logs({ status: 'error', origin: 'report', message: 'csp_violation: x' })).toBe(true)
  })
})

describe('onRouterTransitionStart', () => {
  it('is re-exported from the Next.js plugin', () => {
    expect(reExported).toBe(onRouterTransitionStart)
  })
})

describe('isCancelledPrefetch', () => {
  it('matches a status 0 request for an RSC payload', () => {
    expect(isCancelledPrefetch(0, 'https://example.com/news/?_rsc=xyz')).toBe(true)
  })

  it('ignores other statuses, other URLs, and missing values', () => {
    expect(isCancelledPrefetch(500, '/news/?_rsc=xyz')).toBe(false)
    expect(isCancelledPrefetch(0, '/news/')).toBe(false)
    expect(isCancelledPrefetch(0, undefined)).toBe(false)
    expect(isCancelledPrefetch(undefined, '/news/?_rsc=xyz')).toBe(false)
  })
})

describe('isBlockedTracker', () => {
  it('matches status 0 to each listed host and its subdomains', () => {
    for (const host of [
      'google-analytics.com',
      'analytics.google.com',
      'googletagmanager.com',
      'doubleclick.net',
      'googlesyndication.com',
      'adtrafficquality.google',
    ]) {
      expect(isBlockedTracker(0, `https://${host}/x`)).toBe(true)
      expect(isBlockedTracker(0, `https://region1.${host}/x`)).toBe(true)
    }
    expect(isBlockedTracker(0, 'https://region1.analytics.google.com/g/collect')).toBe(true)
  })

  it("matches GA4's fallback beacon on google.com, and no other google.com path", () => {
    expect(isBlockedTracker(0, 'https://www.google.com/g/collect?v=2&tid=G-X')).toBe(true)
    expect(isBlockedTracker(0, 'https://google.com/g/collect')).toBe(true)
    expect(isBlockedTracker(0, 'https://www.google.com/recaptcha/api.js')).toBe(false)
    expect(isBlockedTracker(0, 'https://www.google.com/g/collectx')).toBe(false)
    expect(isBlockedTracker(0, 'https://maps.google.com/g/collect')).toBe(false)
    expect(isBlockedTracker(500, 'https://www.google.com/g/collect')).toBe(false)
  })

  it('ignores look-alike hosts, other statuses, and missing or malformed values', () => {
    expect(isBlockedTracker(0, 'https://notgoogle-analytics.com/g/collect')).toBe(false)
    expect(isBlockedTracker(0, 'https://google-analytics.com.evil.example/g/collect')).toBe(false)
    expect(isBlockedTracker(500, 'https://www.google-analytics.com/g/collect')).toBe(false)
    expect(isBlockedTracker(undefined, 'https://www.google-analytics.com/g/collect')).toBe(false)
    expect(isBlockedTracker(0, undefined)).toBe(false)
    expect(isBlockedTracker(0, 'https://[bad')).toBe(false)
    expect(isBlockedTracker(0, '/g/collect')).toBe(false)
  })
})

describe('isResizeObserverLoop', () => {
  it('matches the ResizeObserver loop notice', () => {
    expect(
      isResizeObserverLoop('ResizeObserver loop completed with undelivered notifications.'),
    ).toBe(true)
    expect(isResizeObserverLoop('Uncaught "ResizeObserver loop limit exceeded"')).toBe(true)
  })

  it('ignores other messages and a missing one', () => {
    expect(isResizeObserverLoop('TypeError: x is undefined')).toBe(false)
    expect(isResizeObserverLoop(undefined)).toBe(false)
  })
})

describe('isBot', () => {
  it('flags webdriver and bot-like user agents', () => {
    expect(isBot({ webdriver: true, userAgent: 'Mozilla/5.0' })).toBe(true)
    expect(isBot({ webdriver: false, userAgent: 'Mozilla/5.0 HeadlessChrome/120' })).toBe(true)
    expect(isBot({ userAgent: 'Googlebot/2.1' })).toBe(true)
  })

  it('passes a phone whose model name ends in bot', () => {
    const userAgent = 'Mozilla/5.0 (Linux; Android 12; CUBOT P50) Chrome/120 Mobile Safari/537.36'
    expect(isBot({ webdriver: false, userAgent })).toBe(false)
  })

  it.each([
    'Mozilla/5.0 (compatible; AdsBot-Google; +http://www.google.com/adsbot.html)',
    'Mediapartners-Google',
    'Mozilla/5.0 Chrome/120 Safari/537.36 Chrome-Lighthouse',
  ])('flags Google tools: %s', (userAgent) => {
    expect(isBot({ userAgent })).toBe(true)
  })

  it('passes an ordinary browser', () => {
    expect(isBot({ webdriver: false, userAgent: 'Mozilla/5.0 (Macintosh) Safari/605' })).toBe(false)
  })
})

describe('isThirdPartyError', () => {
  const origin = 'https://example.com'

  it('keeps an error with a first-party frame', () => {
    const stack = `Error: x\n  at f (${origin}/_next/static/a.js:1:2)\n  at g (https://ads.example/x.js:1:1)`
    expect(isThirdPartyError('source', stack, origin)).toBe(false)
  })

  it('keeps a custom error from the error boundaries, even without a stack', () => {
    expect(isThirdPartyError('custom', undefined, origin)).toBe(false)
  })

  it('drops an error with only third-party frames or no stack', () => {
    expect(
      isThirdPartyError('source', 'Error\n  at f (https://ads.example/x.js:1:1)', origin),
    ).toBe(true)
    expect(isThirdPartyError('source', undefined, origin)).toBe(true)
  })

  it('does not match a look-alike origin', () => {
    expect(
      isThirdPartyError('source', 'at f (https://example.com.evil.net/a.js:1:1)', origin),
    ).toBe(true)
  })

  it('leaves other sources alone', () => {
    expect(isThirdPartyError('report', undefined, origin)).toBe(false)
    expect(isThirdPartyError('network', undefined, origin)).toBe(false)
  })
})

describe('isIntervention', () => {
  it('drops intervention reports only', () => {
    expect(isIntervention('report', 'intervention: Slow network')).toBe(true)
    expect(isIntervention('report', "csp_violation: 'x' blocked by 'img-src' directive")).toBe(
      false,
    )
    expect(isIntervention('source', 'intervention: x')).toBe(false)
    expect(isIntervention('report', undefined)).toBe(false)
  })
})
