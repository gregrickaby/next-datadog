# @gregrickaby/next-datadog

Datadog logging for Next.js. Server logs go to the Logs Intake API with APM trace ids attached. Errors Next catches are logged for you.

## Install

```sh
npm i @gregrickaby/next-datadog dd-trace server-only
```

`next`, `dd-trace`, and `server-only` are peer dependencies.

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
