// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

describe('main', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('mounts into #app', async () => {
    document.body.innerHTML = '<div id="app"></div>'
    await import('./main')
    const app = document.querySelector('#app')
    expect(app?.textContent).toBe('next-datadog')
    expect(app?.className).toBe('app')
  })

  it('does nothing without #app', async () => {
    document.body.innerHTML = ''
    await import('./main')
    expect(document.body.innerHTML).toBe('')
  })
})
