import { datadogLogs } from '@datadog/browser-logs'
import { nextjsPlugin } from '@datadog/browser-rum-nextjs'
import { datadogRum } from '@datadog/browser-rum-slim'

export { onRouterTransitionStart } from '@datadog/browser-rum-nextjs'

/** A cancelled RSC prefetch fails with status 0 and an `_rsc=` URL, but isn't an error. */
export function isCancelledPrefetch(statusCode: number | undefined, url: string | undefined) {
  return statusCode === 0 && Boolean(url?.includes('_rsc='))
}

const TRACKER_HOSTS = [
  'google-analytics.com',
  'analytics.google.com',
  'googletagmanager.com',
  'doubleclick.net',
  'googlesyndication.com',
  'adtrafficquality.google',
]

/**
 * A request to an analytics or ad host that fails with status 0 got no
 * response: a blocker or a dropped connection stopped it, which the site can't fix.
 * GA4 retries a blocked beacon at `www.google.com/g/collect`, so that one path
 * on google.com counts too.
 */
export function isBlockedTracker(statusCode: number | undefined, url: string | undefined) {
  if (statusCode !== 0 || !url) {
    return false
  }
  let parsed: URL
  try {
    parsed = new URL(url, 'http://x')
  } catch {
    return false
  }
  const { hostname, pathname } = parsed
  if ((hostname === 'google.com' || hostname === 'www.google.com') && pathname === '/g/collect') {
    return true
  }
  return TRACKER_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`))
}

/**
 * Chrome reports a ResizeObserver whose callback resized what it watches as an
 * uncaught error with no stack. The site has no ResizeObserver, so it comes
 * from an extension or the browser, and the next frame delivers the change.
 */
export function isResizeObserverLoop(message: string | undefined) {
  return Boolean(message?.includes('ResizeObserver loop'))
}

interface NavigatorLike {
  webdriver?: boolean
  userAgent: string
}

interface LocationLike {
  hostname: string
  pathname: string
  origin: string
  href: string
}

interface BrowserGlobals {
  location: LocationLike
  navigator: NavigatorLike
}

/** Headless and automated browsers would skew page speed numbers. */
export function isBot(navigatorLike: NavigatorLike) {
  return (
    Boolean(navigatorLike.webdriver) ||
    /\bbot\b|bot\/|adsbot|mediapartners-google|lighthouse|headless|crawler|spider/i.test(
      navigatorLike.userAgent,
    )
  )
}

/**
 * An uncaught error whose stack has no frame from the page's own origin comes
 * from an ad, widget, or extension script, which the site can't fix.
 */
export function isThirdPartyError(
  source: string | undefined,
  stack: string | undefined,
  origin: string,
) {
  return source === 'source' && !stack?.includes(`${origin}/`)
}

/** Chrome reports blocked or deprecated browser behavior as an intervention; CSP reports are kept. */
export function isIntervention(source: string | undefined, message: string | undefined) {
  return source === 'report' && Boolean(message?.startsWith('intervention:'))
}

export interface DatadogClientOptions {
  applicationId?: string
  clientToken?: string
  site?: string
  service?: string
  env?: string
  version?: string
  /** Return true to keep Datadog off for this page, such as a private path. */
  skip?: () => boolean
  /** Global context properties set on RUM and browser logs; undefined values are skipped. */
  context?: Record<string, unknown>
}

/** Starts browser RUM and logs. Does nothing without an application ID and client token, for bots, or when `skip` returns true. */
export function initDatadog(options: DatadogClientOptions): void {
  const { applicationId, clientToken, site, service, env, version, skip, context } = options
  const { location, navigator } = globalThis as unknown as BrowserGlobals

  if (!applicationId || !clientToken || isBot(navigator) || skip?.()) {
    return
  }

  const shared = {
    clientToken,
    site,
    service,
    env,
    version: version || undefined,
  }

  datadogRum.init({
    ...shared,
    applicationId,
    // The slim SDK bundles no session replay code: no DOM, text, or input value is recorded.
    sessionSampleRate: 100,
    // Off: a page can load dozens of images, and each one would be an event.
    trackResources: false,
    trackUserInteractions: true,
    trackLongTasks: true,
    defaultPrivacyLevel: 'mask-user-input',
    // Trace headers on the site's own requests, so a slow interaction in RUM links to its server trace in APM.
    allowedTracingUrls: [(url) => new URL(url, location.href).origin === location.origin],
    traceSampleRate: 100,
    plugins: [nextjsPlugin()],
    beforeSend: (event) =>
      !(
        event.type === 'error' &&
        // Next sends caught render errors to console.error too; the error boundaries report them once.
        (event.error.source === 'console' ||
          isCancelledPrefetch(event.error.resource?.status_code, event.error.resource?.url) ||
          isResizeObserverLoop(event.error.message) ||
          isIntervention(event.error.source, event.error.message) ||
          isThirdPartyError(event.error.source, event.error.stack, location.origin))
      ),
  })

  datadogLogs.init({
    ...shared,
    forwardErrorsToLogs: true,
    beforeSend: (log) =>
      !(
        log.status === 'error' &&
        (isCancelledPrefetch(log.http?.status_code, log.http?.url) ||
          isBlockedTracker(log.http?.status_code, log.http?.url) ||
          isResizeObserverLoop(log.message) ||
          isIntervention(log.origin, log.message) ||
          isThirdPartyError(log.origin, log.error?.stack, location.origin))
      ),
  })

  for (const [key, value] of Object.entries(context ?? {})) {
    if (value !== undefined) {
      datadogRum.setGlobalContextProperty(key, value)
      datadogLogs.setGlobalContextProperty(key, value)
    }
  }
}
