/*
 * Datadog's browser SDK reads these through the site's client instrumentation, so `next.config`
 * inlines them at build time: the host (Coolify, for example) must mark them as build variables.
 * The client token is a public, write-only key. `env` also inlines into the server bundles, so
 * `createLogger` reads these values as of build time (`DD_VERSION` falls back to `SOURCE_COMMIT`,
 * which Coolify provides at build).
 */

export interface DatadogEnvOptions {
  service: string
  site?: string
}

/** The `DD_*` values to spread into `next.config`'s `env`. */
export function datadogEnv({ service, site = 'us5.datadoghq.com' }: DatadogEnvOptions): {
  DD_APPLICATION_ID: string
  DD_CLIENT_TOKEN: string
  DD_SITE: string
  DD_SERVICE: string
  DD_ENV: string
  DD_VERSION: string
} {
  return {
    DD_APPLICATION_ID: process.env.DD_APPLICATION_ID ?? '',
    DD_CLIENT_TOKEN: process.env.DD_CLIENT_TOKEN ?? '',
    DD_SITE: process.env.DD_SITE || site,
    DD_SERVICE: process.env.DD_SERVICE || service,
    DD_ENV:
      process.env.DD_ENV || (process.env.NODE_ENV === 'production' ? 'production' : 'development'),
    DD_VERSION: process.env.DD_VERSION || process.env.SOURCE_COMMIT || '',
  }
}
