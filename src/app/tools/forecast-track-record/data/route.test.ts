/** @jest-environment node */

import { createServerServiceRoleClient } from '@/utils/supabase'
import { GET } from './route'

jest.mock('@/utils/supabase', () => ({
  createServerServiceRoleClient: jest.fn(),
}))

const rpc = jest.fn()

beforeEach(() => {
  jest.clearAllMocks()
  ;(createServerServiceRoleClient as jest.Mock).mockReturnValue({ rpc })
})

describe('GET /tools/forecast-track-record/data', () => {
  it('returns the stored run to anyone with the link, noindex and edge-cached', async () => {
    rpc.mockResolvedValueOnce({
      data: {
        as_of: '2026-11-14',
        summary: { min_n: 1 },
        authors: [
          {
            username: 'alice',
            score: { author: 'alice', _order: 0 },
            profile: null,
            claims: [{ id: '1', a: 'alice' }],
          },
        ],
      },
      error: null,
    })
    const response = await GET()
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain('public')
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=300')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    expect(await response.json()).toMatchObject({
      as_of: '2026-11-14',
      min_n: 1,
      authors: [{ author: 'alice' }],
      claims: [{ id: '1' }],
    })
  })

  it('returns null uncached when no run is stored', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null })
    const response = await GET()
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    expect(await response.json()).toBeNull()
  })

  it('hides database errors', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'secret' } })
    const response = await GET()
    expect(response.status).toBe(503)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.text()).not.toContain('secret')
    log.mockRestore()
  })
})
