# @gregrickaby/next-datadog

Datadog logging and RUM for Next.js. Server logs go to the Logs Intake API with APM trace ids attached. Errors Next catches are logged for you. In the browser, RUM and browser logs start with filters that drop noise the site can't fix.

## Install

```sh
npm i @gregrickaby/next-datadog dd-trace server-only @datadog/browser-rum-slim @datadog/browser-logs @datadog/browser-rum-nextjs
```

`next`, `dd-trace`, `server-only`, and the three `@datadog/browser-*` packages are peer dependencies.

## next.config.ts

`datadogEnv` inlines the `DD_*` values at build time. Mark them as build variables on your host.

```ts
import type { NextConfig } from 'next'
import { datadogEnv } from '@gregrickaby/next-datadog/config'

const nextConfig: NextConfig = {
  env: datadogEnv({ service: 'my-site' }),
}

export default nextConfig
```

`DD_VERSION` falls back to `SOURCE_COMMIT`.

## lib/logger.ts

```ts
import { createLogger } from '@gregrickaby/next-datadog/server'

export const logger = createLogger({ service: 'my-site' })
```

## instrumentation.ts

Import the package inside the functions. A top-level import would pull `dd-trace` into the edge build.

```ts
import type { Instrumentation } from 'next'

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { logger } = await import('@/lib/logger')
  const { registerHeartbeat } = await import('@gregrickaby/next-datadog/server')
  registerHeartbeat(logger)
}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { logger } = await import('@/lib/logger')
  const { createOnRequestError } = await import('@gregrickaby/next-datadog/server')
  await createOnRequestError(logger)(...args)
}
```

Use the logger anywhere on the server: `await logger.info('Signed in', { userId })`. Fields you pass cannot overwrite `message`, `status`, `service`, `ddsource`, `ddtags`, or the trace ids.

`errorFields(error)` returns Datadog's error attributes, so Error Tracking groups the entries:

```ts
await logger.error('Charge failed', errorFields(error))
// { error: { message, stack, kind } }
```

Outside production, or without an API key, entries go to the console.

## instrumentation-client.ts

Pass the inlined `DD_*` values in. The package never reads `process.env` in the browser.

```ts
import { initDatadog } from '@gregrickaby/next-datadog/client'

export { onRouterTransitionStart } from '@gregrickaby/next-datadog/client'

initDatadog({
  applicationId: process.env.DD_APPLICATION_ID,
  clientToken: process.env.DD_CLIENT_TOKEN,
  site: process.env.DD_SITE,
  service: process.env.DD_SERVICE,
  env: process.env.DD_ENV,
  version: process.env.DD_VERSION,
  // Keep RUM off pages that show personal data.
  skip: () => /^\/(login|admin)(\/|$)/.test(window.location.pathname),
  // Added to every RUM event and browser log. Undefined values are left out.
  context: { region: 'us-east' },
})
```

RUM stays off without an application id and client token, and for bots and headless browsers. It uses the slim SDK, so it records no session replay. Before sending, it drops:

- console errors, which the error boundaries already report
- cancelled RSC prefetches
- requests to analytics and ad hosts (Google Analytics and its `www.google.com/g/collect` fallback, Tag Manager, DoubleClick, AdSense) that got no response because a blocker or a dropped connection stopped them, in browser logs only
- the ResizeObserver loop notice
- Chrome intervention reports (CSP reports are kept)
- uncaught errors whose stack has no frame from the site's own origin (a site that serves its scripts from a CDN through `assetPrefix` would lose every uncaught error)

The filters are exported too: `isBot`, `isCancelledPrefetch`, `isBlockedTracker`, `isResizeObserverLoop`, `isIntervention`, and `isThirdPartyError`.

## Start script

Load the tracer before Next starts:

```sh
NODE_OPTIONS="$NODE_OPTIONS --require dd-trace/init" next start
```

## Environment variables

| Variable            | Used for                                         |
| ------------------- | ------------------------------------------------ |
| `DD_API_KEY`        | Logs Intake API key. Server only.                |
| `DD_SERVICE`        | Service name.                                    |
| `DD_SITE`           | Datadog site. Default `us5.datadoghq.com`.       |
| `DD_ENV`            | Environment tag. Default `production`.           |
| `DD_VERSION`        | Adds a `version:` tag when set.                  |
| `DD_APPLICATION_ID` | RUM application id, passed through `datadogEnv`. |
| `DD_CLIENT_TOKEN`   | RUM client token, passed through `datadogEnv`.   |

## License

MIT
