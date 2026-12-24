import test from 'node:test'
import assert from 'node:assert/strict'
import { switchScannedUidToMain } from '../model/uidSwitch.js'

const COOKIE = 'ltoken=test;ltuid=449707360;cookie_token=test'

function createUser(uids = {}, selectable = true) {
  const calls = []
  let saves = 0
  return {
    calls,
    get saves() { return saves },
    user: {
      mysUsers: uids ? { '449707360': { getUid: game => uids[game] || '' } } : {},
      setMainUid(uid, game, save) {
        calls.push({ uid, game, save })
        return typeof selectable === 'function' ? selectable(game, uid) : selectable
      },
      async save() { saves++ }
    }
  }
}

test('scan switches each game UID under the scanned passport and saves once', async () => {
  const h = createUser({ gs: '351599707', sr: '164824257', zzz: '43616782' })
  const switched = await switchScannedUidToMain({ user_id: '3457153885' }, COOKIE, { user: h.user })
  assert.deepEqual(h.calls, [
    { uid: '351599707', game: 'gs', save: false },
    { uid: '164824257', game: 'sr', save: false },
    { uid: '43616782', game: 'zzz', save: false },
  ])
  assert.deepEqual(switched, [
    { game: 'gs', uid: '351599707' },
    { game: 'sr', uid: '164824257' },
    { game: 'zzz', uid: '43616782' },
  ])
  assert.equal(h.saves, 1)
})

test('scan switch skips missing games and does not save when UID is not selectable', async () => {
  const h = createUser({ sr: '164824257' }, game => game === 'gs')
  const switched = await switchScannedUidToMain({}, COOKIE, { user: h.user })
  assert.deepEqual(switched, [])
  assert.equal(h.saves, 0)
  assert.equal(h.calls.length, 1)
})

test('scan switch does nothing without a scanned passport cookie', async () => {
  const h = createUser({ gs: '351599707' })
  assert.deepEqual(await switchScannedUidToMain({}, '', { user: h.user }), [])
  assert.equal(h.calls.length, 0)
  assert.equal(h.saves, 0)
})
