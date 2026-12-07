import { summarizeIncoming } from './incomingData'

const now = new Date('2026-12-07T12:00:00Z')

test('groups sources into columns and fills days with no data', () => {
  const { days, latest } = summarizeIncoming(
    [
      {
        day: '2026-12-06',
        source: 'autorefresh',
        tweets: 291964,
        latest_observed_at: '2026-12-06T23:49:57.000Z',
      },
      {
        day: '2026-12-07',
        source: 'autorefresh',
        tweets: 100,
        latest_observed_at: '2026-12-07T05:00:00.000Z',
      },
      {
        day: '2026-12-06',
        source: 'firehose_browser_extension',
        tweets: 4958,
        latest_observed_at: '2026-12-06T23:58:00.000Z',
      },
      {
        day: '2026-12-06',
        source: 'autorefresh_policy_tombstone',
        tweets: 255,
        latest_observed_at: null,
      },
      {
        day: '2026-12-06',
        source: 'member_tweet_deletion',
        tweets: 5,
        latest_observed_at: null,
      },
      {
        day: '2026-12-06',
        source: 'something_new',
        tweets: 9,
        latest_observed_at: null,
      },
    ],
    3,
    now,
  )
  expect(days).toEqual([
    {
      day: '2026-12-07',
      autorefresh: 100,
      extension: 0,
      archive: 0,
      removed: 0,
    },
    {
      day: '2026-12-06',
      autorefresh: 291964,
      extension: 4958,
      archive: 0,
      removed: 260,
    },
    { day: '2026-12-05', autorefresh: 0, extension: 0, archive: 0, removed: 0 },
  ])
  expect(latest.autorefresh).toBe('2026-12-07T05:00:00.000Z')
  expect(latest.archive).toBeNull()
})
