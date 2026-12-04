/** @jest-environment node */

import { isAdminUser } from '@/app/admin/data'
import { getCurrentUser } from '@/lib/portal/auth'
import { createServerServiceRoleClient } from '@/utils/supabase'
import { GET } from './route'

jest.mock('@/app/admin/data', () => ({ isAdminUser: jest.fn() }))
jest.mock('@/lib/portal/auth', () => ({ getCurrentUser: jest.fn() }))
jest.mock('@/utils/supabase', () => ({
  createServerServiceRoleClient: jest.fn(),
}))

const rpc = jest.fn()
const as = (user: unknown, admin: boolean) => {
  ;(getCurrentUser as jest.Mock).mockResolvedValue(user)
  ;(isAdminUser as jest.Mock).mockReturnValue(admin)
}

beforeEach(() => {
  jest.clearAllMocks()
  ;(createServerServiceRoleClient as jest.Mock).mockReturnValue({ rpc })
})

describe('GET /tools/forecast-track-record/data', () => {
  it('reads nothing for visitors and members who are not admins', async () => {
    as(null, false)
    expect((await GET()).status).toBe(401)
    as({ id: 'member' }, false)
    const response = await GET()
    expect(response.status).toBe(404)
    expect(response.headers.get('Cache-Control')).toContain('no-store')
    expect(createServerServiceRoleClient).not.toHaveBeenCalled()
  })

  it('returns the stored run to admins, uncached, or null without one', async () => {
    as({ id: 'admin' }, true)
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
    expect(response.headers.get('Cache-Control')).toContain('private, no-store')
    expect(response.headers.get('X-Robots-Tag')).toContain('noindex')
    expect(await response.json()).toMatchObject({
      as_of: '2026-11-14',
      min_n: 1,
      authors: [{ author: 'alice' }],
      claims: [{ id: '1' }],
    })
    rpc.mockResolvedValueOnce({ data: null, error: null })
    expect(await (await GET()).json()).toBeNull()
  })

  it('hides database errors', async () => {
    as({ id: 'admin' }, true)
    const log = jest.spyOn(console, 'error').mockImplementation(() => {})
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'secret' } })
    const response = await GET()
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('secret')
    log.mockRestore()
  })
})
