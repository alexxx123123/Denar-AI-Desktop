import { describe, expect, it, vi } from 'vitest'

import {
  DENAR_GITHUB_FULL_ENDPOINT,
  DENAR_GITHUB_READONLY_ENDPOINT,
  DENAR_PROTECTED_GITHUB_PREFIX
} from '@shared/ai/denarIntegrationCatalog'
import type { McpServer } from '@shared/data/types/mcpServer'

import { listDenarGitHubRepositories, supportsDenarGitHubRepositories } from '../denarGitHubRepositories'

const row = (name: string, login = 'fixture-owner', privateRepo = false) => ({
  name,
  owner: { login },
  private: privateRepo
})
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
const signal = new AbortController().signal
const token = 'Bearer fixture'
const content = (value: Awaited<ReturnType<typeof listDenarGitHubRepositories>>) =>
  JSON.parse((value.content[0] as { text: string }).text)

describe('Denar authenticated GitHub listing', () => {
  it('lists owned repositories by normalized name with one authenticated GET, not search', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(response([row('Sample-AI-Desktop'), row('Sample-AI-Mobile'), row('Other')]))
    const output = await listDenarGitHubRepositories(token, { nameFilter: 'sample ai' }, signal, () => {}, fetcher)
    expect(content(output)).toMatchObject({
      source: 'authenticated_owned_repositories',
      complete: true,
      repositories: [{ full_name: 'fixture-owner/Sample-AI-Desktop' }, { full_name: 'fixture-owner/Sample-AI-Mobile' }]
    })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.github.com/user/repos?affiliation=owner&visibility=all&per_page=100&page=1',
      expect.objectContaining({
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        headers: expect.objectContaining({ Authorization: token })
      })
    )
  })
  it('verifies public owner metadata when the scoped listing is empty without claiming private access', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response([]))
      .mockResolvedValueOnce(response({ login: 'fixture-owner', public_repos: 2 }))
      .mockResolvedValueOnce(
        response([
          row('Sample-AI-Desktop'),
          row('Sample-AI-Mobile'),
          row('Unrelated', 'different-owner'),
          row('Private', 'fixture-owner', true)
        ])
      )
    const output = await listDenarGitHubRepositories(token, {}, signal, () => {}, fetcher)
    expect(content(output)).toMatchObject({
      source: 'authenticated_public_owner_listing',
      account: 'fixture-owner',
      repositories: [{ name: 'Sample-AI-Desktop' }, { name: 'Sample-AI-Mobile' }]
    })
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls[2][0]).toContain('/users/fixture-owner/repos?type=owner')
  })
  it.each([401, 403, 429, 500])(
    'reports HTTP %s as an error without public fallback or leaking response data',
    async (status) => {
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({ secret: 'do-not-show' }, status))
      const output = await listDenarGitHubRepositories(token, {}, signal, () => {}, fetcher)
      expect(output.isError).toBe(true)
      expect(JSON.stringify(output)).not.toContain('do-not-show')
      expect(fetcher).toHaveBeenCalledTimes(1)
    }
  )
  it('does not silently treat malformed responses as empty lists', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({ items: [] }))
    expect((await listDenarGitHubRepositories(token, {}, signal, () => {}, fetcher)).isError).toBe(true)
  })
  it('checks the live grant on every page and never follows caller-supplied URLs', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(response(Array.from({ length: 100 }, (_, i) => row('repo-' + i))))
    const checker = vi
      .fn()
      .mockImplementationOnce(() => {})
      .mockImplementation(() => {
        throw new Error('revoked')
      })
    expect((await listDenarGitHubRepositories(token, {}, signal, checker, fetcher)).isError).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(
      (await listDenarGitHubRepositories(token, { url: 'https://example.com' }, signal, () => {}, fetcher)).isError
    ).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('exposes only on an active official protected GitHub configuration', () => {
    const server = {
      id: 'github',
      name: 'GitHub',
      isActive: true,
      type: 'streamableHttp',
      baseUrl: DENAR_GITHUB_READONLY_ENDPOINT,
      headers: { Authorization: DENAR_PROTECTED_GITHUB_PREFIX + 'fixture' }
    } as McpServer
    expect(supportsDenarGitHubRepositories(server)).toBe(true)
    expect(supportsDenarGitHubRepositories({ ...server, baseUrl: DENAR_GITHUB_FULL_ENDPOINT })).toBe(true)
    expect(supportsDenarGitHubRepositories({ ...server, isActive: false })).toBe(false)
    expect(supportsDenarGitHubRepositories({ ...server, baseUrl: 'https://example.com/mcp' })).toBe(false)
    expect(supportsDenarGitHubRepositories({ ...server, headers: { Authorization: 'Bearer fake' } })).toBe(false)
  })
})
