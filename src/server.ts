import 'server-only'

import tracer from 'dd-trace'
import type { Instrumentation } from 'next'
import { after } from 'next/server.js'

/*
 * Structured server logs for Datadog's Logs Intake API. Plain `fetch`, so route handlers and
 * server actions can use it alike. Without an API key, or outside production, entries go to the
 * console instead. No visitor IPs, raw headers, or query strings ever reach a log entry.
 */

export type LogFields = Record<string, unknown>
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LoggerOptions {
  /** Defaults to `DD_SERVICE`. */
  service?: string
  /** Defaults to `DD_SITE`, then `us5.datadoghq.com`. */
  site?: string
  /** Defaults to `DD_ENV`, then `production`. */
  env?: string
  /** Defaults to `DD_VERSION`. Adds a `version:` tag when set. */
  version?: string
  /** Defaults to `DD_API_KEY`. */
  apiKey?: string
}

export interface Logger {
  debug: (message: string, fields?: LogFields) => Promise<void>
  info: (message: string, fields?: LogFields) => Promise<void>
  warn: (message: string, fields?: LogFields) => Promise<void>
  error: (message: string, fields?: LogFields) => Promise<void>
}

/** The message, plus the cause's message when there is one (undici's "fetch failed" hides it there). */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const cause = error.cause
  if (cause === undefined) return error.message
  return `${error.message}: ${cause instanceof Error ? cause.message : String(cause)}`
}

/**
 * A caught value as Datadog's `error.*` attributes (message, stack, kind), so Error Tracking
 * groups the log entries. Spread it into a log entry's fields.
 */
export function errorFields(error: unknown): {
  error: { message: string; stack: string | undefined; kind: string | undefined }
} {
  const isError = error instanceof Error
  return {
    error: {
      message: describeError(error),
      stack: isError ? error.stack : undefined,
      kind: isError ? error.name : undefined,
    },
  }
}

function toConsole(level: LogLevel, message: string, fields?: LogFields) {
  const write = level === 'error' ? console.error : level === 'warn' ? console.warn : console.info
  if (fields) {
    write(message, fields)
    return
  }
  write(message)
}

/**
 * `dd.trace_id` and `dd.span_id` of the active span, so Datadog links the entry to its APM trace.
 * The tracer adds these on its own only to loggers it patches; this one posts over HTTP. Empty
 * when nothing is traced (dev, tests, or outside a request).
 */
function traceFields(): LogFields {
  const span = tracer.scope().active()
  if (!span) return {}
  const record: LogFields = {}
  tracer.inject(span.context(), 'log', record)
  return record
}

/** A logger that posts to Datadog in production and writes to the console otherwise. */
export function createLogger(options: LoggerOptions = {}): Logger {
  const service = options.service ?? process.env.DD_SERVICE
  const site = options.site || process.env.DD_SITE || 'us5.datadoghq.com'
  const env = options.env || process.env.DD_ENV || 'production'
  const version = options.version || process.env.DD_VERSION
  const apiKey = options.apiKey || process.env.DD_API_KEY
  const url = `https://http-intake.logs.${site}/api/v2/logs`
  const ddtags = version ? `env:${env},version:${version}` : `env:${env}`

  async function deliver(level: LogLevel, message: string, fields: LogFields): Promise<void> {
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'DD-API-KEY': apiKey! },
        signal: AbortSignal.timeout(5000),
        // Caller fields come first so they cannot overwrite the fields Datadog indexes on.
        body: JSON.stringify([
          { ...fields, message, status: level, service, ddsource: 'nextjs', ddtags },
        ]),
      })
    } catch {
      // A logging failure must never break the request that triggered it.
    }
  }

  function send(level: LogLevel, message: string, fields?: LogFields): Promise<void> {
    if (process.env.NODE_ENV !== 'production' || !apiKey) {
      toConsole(level, message, fields)
      return Promise.resolve()
    }
    // Read the span now: by the time `after` runs, the request's span has ended.
    const entry = { ...fields, ...traceFields() }
    try {
      // Keeps the process alive until the log is sent.
      after(() => deliver(level, message, entry))
      return Promise.resolve()
    } catch {
      // Outside a request (startup, instrumentation): send now, and let the caller await it.
      return deliver(level, message, entry)
    }
  }

  return {
    debug: (message, fields) => send('debug', message, fields),
    info: (message, fields) => send('info', message, fields),
    warn: (message, fields) => send('warn', message, fields),
    error: (message, fields) => send('error', message, fields),
  }
}

/**
 * Server errors Next catches while rendering, in route handlers, and in server actions. The Node
 * runtime only. Export the result as `onRequestError` from `instrumentation.ts`.
 */
export function createOnRequestError(logger: Logger): Instrumentation.onRequestError {
  return async (error, request, context) => {
    if (process.env.NEXT_RUNTIME !== 'nodejs') return
    const digest =
      typeof error === 'object' && error !== null && 'digest' in error
        ? String(error.digest)
        : undefined
    // The path can carry a query string; Datadog gets the path alone.
    const path = request.path.split('?')[0]
    await logger.error(error instanceof Error ? error.message : 'Unhandled request error', {
      ...errorFields(error),
      digest,
      request: { method: request.method, path },
      context,
    })
  }
}

/**
 * A log entry at startup and every 15 minutes by default, so a log monitor can tell an intake key
 * that stopped working from a quiet site. The startup entry keeps back-to-back deploys from
 * opening a gap. `unref` keeps the timer from holding the process open. Call it from `register`
 * in `instrumentation.ts`.
 */
export function registerHeartbeat(logger: Logger, intervalMs = 15 * 60 * 1000): void {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  logger.info('Heartbeat')
  setInterval(() => logger.info('Heartbeat'), intervalMs).unref()
}
