import { afterEach, describe, expect, it, vi } from 'vitest'

import { datadogEnv } from './config.js'

afterEach(() => vi.unstubAllEnvs())

function clear() {
  for (const key of [
    'DD_APPLICATION_ID',
    'DD_CLIENT_TOKEN',
    'DD_SITE',
    'DD_SERVICE',
    'DD_ENV',
    'DD_VERSION',
    'SOURCE_COMMIT',
  ]) {
    vi.stubEnv(key, '')
  }
}

describe('datadogEnv', () => {
  it('uses defaults', () => {
    clear()
    vi.stubEnv('NODE_ENV', 'production')
    expect(datadogEnv({ service: 'site' })).toEqual({
      DD_APPLICATION_ID: '',
      DD_CLIENT_TOKEN: '',
      DD_SITE: 'us5.datadoghq.com',
      DD_SERVICE: 'site',
      DD_ENV: 'production',
      DD_VERSION: '',
    })
  })

  it('defaults env to development outside production', () => {
    clear()
    vi.stubEnv('NODE_ENV', 'development')
    expect(datadogEnv({ service: 'site' }).DD_ENV).toBe('development')
  })

  it('falls back to SOURCE_COMMIT for the version', () => {
    clear()
    vi.stubEnv('SOURCE_COMMIT', 'deadbeef')
    expect(datadogEnv({ service: 'site' }).DD_VERSION).toBe('deadbeef')
  })

  it('prefers DD_* variables, and takes the site option as the default', () => {
    clear()
    vi.stubEnv('DD_APPLICATION_ID', 'app')
    vi.stubEnv('DD_CLIENT_TOKEN', 'tok')
    vi.stubEnv('DD_SERVICE', 'envsvc')
    vi.stubEnv('DD_ENV', 'staging')
    vi.stubEnv('DD_VERSION', '1.0.0')
    vi.stubEnv('SOURCE_COMMIT', 'deadbeef')
    expect(datadogEnv({ service: 'site', site: 'datadoghq.eu' })).toEqual({
      DD_APPLICATION_ID: 'app',
      DD_CLIENT_TOKEN: 'tok',
      DD_SITE: 'datadoghq.eu',
      DD_SERVICE: 'envsvc',
      DD_ENV: 'staging',
      DD_VERSION: '1.0.0',
    })
  })
})
