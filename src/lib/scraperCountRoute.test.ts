import { NextRequest } from 'next/server'
import { GET } from '@/app/api/scraper-count/route'
import { fetchAnalyticsGatewayJson } from './clickhouseGateway'
import { createServerServiceRoleClient } from '@/utils/supabase'

jest.mock('./clickhouseGateway', () => ({
  fetchAnalyticsGatewayJson: jest.fn(),
}))
jest.mock('@/utils/supabase', () => ({
  createServerServiceRoleClient: jest.fn(),
}))

const gatewayMock = fetchAnalyticsGatewayJson as jest.MockedFunction<
  typeof fetchAnalyticsGatewayJson
>
const serviceRoleMock = createServerServiceRoleClient as jest.MockedFunction<
  typeof createServerServiceRoleClient
>
const rpc = jest.fn()

const URL_7D =
  'https://community-archive.org/api/scraper-count?startDate=2026-11-27T00%3A00%3A00.000Z&endDate=2026-12-04T00%3A00%3A00.000Z'

describe('scraper-count route', () => {
  beforeEach(() => {
    gatewayMock.mockReset()
    rpc.mockReset()
    serviceRoleMock.mockReset()
    serviceRoleMock.mockReturnValue({ rpc } as never)
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => jest.restoreAllMocks())

  test('reads the count from the ClickHouse gateway and keeps the {count} shape', async () => {
    gatewayMock.mockResolvedValue({
      data: {
        count: 57,
        start: '2026-11-27T00:00:00.000Z',
        end: '2026-12-04T00:00:00.000Z',
      },
    })

    const response = await GET(new NextRequest(URL_7D))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ count: 57 })
    expect(response.headers.get('Cache-Control')).toBe(
      's-maxage=300, stale-while-revalidate=3600',
    )
    const [path, params, options] = gatewayMock.mock.calls[0]!
    expect(path).toEqual(['scraper-count'])
    expect(params!.toString()).toBe(
      'start=2026-11-27T00%3A00%3A00.000Z&end=2026-12-04T00%3A00%3A00.000Z',
    )
    expect(options).toEqual({ timeoutMs: 10_000 })
    expect(serviceRoleMock).not.toHaveBeenCalled()
  })

  test('falls back to the PostgreSQL RPC while the gateway route is not live', async () => {
    gatewayMock.mockRejectedValue(
      new Error('ClickHouse analytics request failed (404)'),
    )
    rpc.mockResolvedValue({ data: 41, error: null })

    const response = await GET(new NextRequest(URL_7D))

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ count: 41 })
    expect(rpc).toHaveBeenCalledWith('get_unique_scraper_count', {
      start_date: '2026-11-27T00:00:00.000Z',
      end_date: '2026-12-04T00:00:00.000Z',
    })
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('scraper_count_fallback'),
      expect.anything(),
    )
  })

  test('treats a malformed gateway count as a failure', async () => {
    gatewayMock.mockResolvedValue({ data: { count: -1 } })
    rpc.mockResolvedValue({ data: 3, error: null })

    const response = await GET(new NextRequest(URL_7D))

    expect(await response.json()).toEqual({ count: 3 })
  })

  test('answers 500 when both paths fail', async () => {
    gatewayMock.mockRejectedValue(new Error('down'))
    rpc.mockResolvedValue({ data: null, error: { message: 'gone' } })

    const response = await GET(new NextRequest(URL_7D))

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      error: 'Failed to fetch scraper count',
    })
  })

  test('rejects bad ranges before calling either backend', async () => {
    for (const url of [
      'https://community-archive.org/api/scraper-count',
      'https://community-archive.org/api/scraper-count?startDate=x&endDate=y',
      'https://community-archive.org/api/scraper-count?startDate=2026-12-04T00%3A00%3A00.000Z&endDate=2026-11-27T00%3A00%3A00.000Z',
      'https://community-archive.org/api/scraper-count?startDate=2024-01-01T00%3A00%3A00.000Z&endDate=2026-12-04T00%3A00%3A00.000Z',
    ]) {
      expect((await GET(new NextRequest(url))).status).toBe(400)
    }
    expect(gatewayMock).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
})
