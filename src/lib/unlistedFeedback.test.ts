import {
  addComment,
  applyVote,
  createEmptyStore,
  deleteComment,
  isValidItemKey,
  normalizeStore,
  serializeFeedbackForViewer,
} from './unlistedFeedback'

describe('unlistedFeedback store helpers', () => {
  it('validates item keys strictly', () => {
    expect(isValidItemKey('project:TPOT-001')).toBe(true)
    expect(isValidItemKey('person:@NeelNanda5')).toBe(true)
    expect(isValidItemKey('export:book:mcgilchrist')).toBe(true)
    expect(isValidItemKey('')).toBe(false)
    expect(isValidItemKey('has spaces')).toBe(false)
    expect(isValidItemKey('bad<script>')).toBe(false)
  })

  it('tracks thumbs up, thumbs down, switching, and clearing without leaking voterIds', () => {
    const store = createEmptyStore()
    applyVote(store, 'project:TPOT-001', 'voter-a', 1)
    applyVote(store, 'project:TPOT-001', 'voter-b', -1)
    applyVote(store, 'project:TPOT-001', 'voter-a', -1)

    const forA = serializeFeedbackForViewer(
      'tpot-funding-case',
      store,
      'voter-a',
    )
    expect(forA.items['project:TPOT-001']).toEqual({
      up: 0,
      down: 2,
      myVote: -1,
      comments: [],
    })
    expect(forA.totals).toEqual({ votes: 2, comments: 0 })

    // Clear voter-a's vote
    applyVote(store, 'project:TPOT-001', 'voter-a', 0)
    const afterClear = serializeFeedbackForViewer(
      'tpot-funding-case',
      store,
      'voter-a',
    )
    expect(afterClear.items['project:TPOT-001'].down).toBe(1)
    expect(afterClear.items['project:TPOT-001'].myVote).toBe(0)
  })

  it('adds and deletes comments with owner-only enforcement and redacts voterId', () => {
    const store = createEmptyStore()
    const res = addComment(
      store,
      'person:@TheZvi',
      'voter-a',
      '  Definitely ask him!  ',
      'Jan',
      'c-1',
    )
    expect(res.ok).toBe(true)

    const forA = serializeFeedbackForViewer(
      'tpot-funding-case',
      store,
      'voter-a',
    )
    const forB = serializeFeedbackForViewer(
      'tpot-funding-case',
      store,
      'voter-b',
    )
    expect(forA.items['person:@TheZvi'].comments[0]).toMatchObject({
      id: 'c-1',
      authorName: 'Jan',
      content: 'Definitely ask him!',
      isOwn: true,
    })
    expect('voterId' in forA.items['person:@TheZvi'].comments[0]).toBe(false)
    expect(forB.items['person:@TheZvi'].comments[0].isOwn).toBe(false)

    // Non-owner cannot delete
    const blocked = deleteComment(store, 'person:@TheZvi', 'voter-b', 'c-1')
    expect(blocked.ok).toBe(false)

    // Owner can delete
    const removed = deleteComment(store, 'person:@TheZvi', 'voter-a', 'c-1')
    expect(removed.ok).toBe(true)
    expect(store.items['person:@TheZvi']).toBeUndefined()
  })

  it('round-trips through normalizeStore safely', () => {
    const store = createEmptyStore()
    applyVote(store, 'export:concept:hyperstition', 'voter-1', 1)
    addComment(
      store,
      'export:concept:hyperstition',
      'voter-1',
      'Great catch',
      '',
      'c-2',
    )
    const roundTripped = normalizeStore(JSON.parse(JSON.stringify(store)))
    const view = serializeFeedbackForViewer(
      'tpot-funding-case',
      roundTripped,
      'voter-1',
    )
    expect(view.items['export:concept:hyperstition'].up).toBe(1)
    expect(
      view.items['export:concept:hyperstition'].comments[0].authorName,
    ).toBe('Anonymous')
  })
})
