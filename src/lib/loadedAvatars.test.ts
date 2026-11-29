import {
  clearLoadedAvatars,
  loadedAvatar,
  rememberLoadedAvatar,
} from './loadedAvatars'

describe('loaded avatars', () => {
  afterEach(clearLoadedAvatars)

  test('finds a photo by account id or handle', () => {
    rememberLoadedAvatar({ accountId: '1', username: 'Alice' }, 'a.jpg')
    expect(loadedAvatar({ accountId: '1' })).toBe('a.jpg')
    expect(loadedAvatar({ username: 'alice' })).toBe('a.jpg')
  })

  test.each(['unknown', 'unknown_user', ''])(
    'never shares a photo between authors called "%s"',
    (username) => {
      rememberLoadedAvatar({ username }, 'a.jpg')
      expect(loadedAvatar({ accountId: '2', username })).toBeUndefined()
    },
  )
})
