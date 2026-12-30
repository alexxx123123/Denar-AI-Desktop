import { afterEach, describe, expect, it, vi } from 'vitest'

import { DENAR_STRATA_BASE_URL, isStrataBaseUrl, isStrataModel } from '@shared/ai/denarLocalSetup'

import { acquireLocalEngine, trackLocalResponse } from '../localEngineActivity'
import {
  isValidProbeToolCall,
  strataEnvironment,
  strataFetch,
  strataServeArgs,
  strataSetupArgs
} from '../localStrataRuntime'

describe('Strata local engine security and plan', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('pins the model, context, port and local-access setup without implicit relocation', () => {
    const args = strataSetupArgs('D:/Denar Models')
    expect(args).toEqual(expect.arrayContaining(['qwen4-35b-a3b', 'Compact', '8192', 'local', '11436', 'denar-qwen4']))
    expect(args).not.toContain('--move-data')
    expect(args).not.toContain('--restart')
    expect(strataServeArgs()).toEqual(
      expect.arrayContaining(['--offline', '127.0.0.1', '11436', '--profile', 'launch-denar-qwen4'])
    )
  })
  it('isolates data paths and does not inherit API or feed secrets', () => {
    const env = strataEnvironment('D:/Denar Models', 'local-key', {
      OPENAI_API_KEY: 'secret',
      STRATA_UPDATE_FEED: 'https://invalid',
      PYTHONPATH: 'malicious',
      PATH: 'system'
    })
    expect(env.STRATA_DATA_DIR).toContain('Denar Models')
    expect(env.STRATA_PROFILE_DIR).toContain('profiles')
    expect(env.STRATA_API_KEY).toBe('local-key')
    expect(env.OPENAI_API_KEY).toBeUndefined()
    expect(env.STRATA_UPDATE_FEED).toBeUndefined()
    expect(env.PYTHONPATH).toBe('')
  })
  it('validates the exact pinned model and endpoint', () => {
    expect(isStrataBaseUrl(DENAR_STRATA_BASE_URL)).toBe(true)
    expect(isStrataBaseUrl('https://127.0.0.1:11436/v1')).toBe(false)
    expect(isStrataBaseUrl('http://127.0.0.1:11436/v1/other')).toBe(false)
    expect(isStrataModel('qwen4-35b-a3b-compact')).toBe(true)
    expect(isStrataModel('qwen4-35b-a3b-cloud')).toBe(false)
  })
  it('rejects remote destinations before launch or network IO', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await expect(strataFetch('qwen4-35b-a3b-compact', 'https://example.com/v1/chat/completions')).rejects.toThrow(
      'blocked'
    )
    await expect(strataFetch('qwen4-35b-a3b-cloud', DENAR_STRATA_BASE_URL + '/chat/completions')).rejects.toThrow(
      'blocked'
    )
    expect(fetch).not.toHaveBeenCalled()
  })
  it('rejects malformed and unexpected synthetic tool calls', () => {
    expect(isValidProbeToolCall({ function: { name: 'denar_probe', arguments: '{"value":"DENAR_OK"}' } })).toBe(true)
    expect(
      isValidProbeToolCall({ function: { name: 'denar_probe', arguments: '{"value":"DENAR_OK","extra":true}' } })
    ).toBe(false)
    expect(isValidProbeToolCall({ function: { name: 'other', arguments: 'not JSON' } })).toBe(false)
  })
})

describe('managed local engine memory isolation', () => {
  it('holds the lease until the response completes and releases idempotently', async () => {
    const release = acquireLocalEngine('ollama')
    const response = trackLocalResponse(new Response('ok'), release)
    expect(() => acquireLocalEngine('strata')).toThrow('Another local AI engine')
    expect(await response.text()).toBe('ok')
    release()
    const releaseStrata = acquireLocalEngine('strata')
    expect(() => acquireLocalEngine('ollama')).toThrow('Another local AI engine')
    releaseStrata()
  })
  it('releases the lease when the response is cancelled', async () => {
    const release = acquireLocalEngine('strata')
    const response = trackLocalResponse(new Response('ok'), release)
    await response.body?.cancel()
    acquireLocalEngine('ollama')()
  })
})
