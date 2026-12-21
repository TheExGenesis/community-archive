import { getCurrentUser } from '@/lib/portal/auth'
import { checkMemberEligibility } from '@/lib/memberEligibility'
import { canReadTweetConversation } from './tweetConversationAccess'

jest.mock('react', () => ({
  ...jest.requireActual('react'),
  cache: (fn: unknown) => fn,
}))
jest.mock('@/lib/portal/auth', () => ({ getCurrentUser: jest.fn() }))
jest.mock('@/lib/memberEligibility', () => ({
  checkMemberEligibility: jest.fn(),
}))

beforeEach(() => jest.resetAllMocks())

test.each([null, { id: '1', is_anonymous: true }])(
  'guests cannot read conversations: %j',
  async (user) => {
    ;(getCurrentUser as jest.Mock).mockResolvedValue(user)
    expect(await canReadTweetConversation()).toBe(false)
    expect(checkMemberEligibility).not.toHaveBeenCalled()
  },
)

test.each([
  [{ isMember: false, optedIn: false, hasCompletedUpload: false }, false],
  [{ isMember: true, optedIn: true, hasCompletedUpload: false }, true],
  [{ isMember: true, optedIn: false, hasCompletedUpload: true }, true],
])('uses live membership eligibility: %j', async (eligibility, allowed) => {
  const user = { id: '1' }
  ;(getCurrentUser as jest.Mock).mockResolvedValue(user)
  ;(checkMemberEligibility as jest.Mock).mockResolvedValue(eligibility)
  expect(await canReadTweetConversation()).toBe(allowed)
  expect(checkMemberEligibility).toHaveBeenCalledWith(user)
})

test('a membership lookup failure keeps the preview locked', async () => {
  ;(getCurrentUser as jest.Mock).mockResolvedValue({ id: '1' })
  ;(checkMemberEligibility as jest.Mock).mockRejectedValue(
    new Error('unavailable'),
  )
  expect(await canReadTweetConversation()).toBe(false)
})
