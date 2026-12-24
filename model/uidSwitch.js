import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { getCookieAccount } from './deviceBinding.js'

const GAME_ORDER = ['gs', 'sr', 'zzz']

/**
 * 将本次扫码通行证在 genshin 中对应的各游戏默认 UID 设为当前 UID。
 * 仅在 #扫码登录 完成 genshin 绑定后调用，不影响普通 CK 绑定和刷新。
 *
 * @param {object} e 消息事件
 * @param {string} cookie 本次扫码拿到的 cookie
 * @param {{ user?: object, noteUserUrl?: string }} options 测试注入
 * @returns {Promise<Array<{ game: string, uid: string }>>} 已切换的游戏 UID
 */
export async function switchScannedUidToMain(e, cookie, options = {}) {
  const ltuid = String(getCookieAccount(cookie) || '').trim()
  if (!ltuid) return []
  let user = options.user
  if (!user) {
    const noteUserUrl = options.noteUserUrl || pathToFileURL(
      path.join(process.cwd(), 'plugins', 'genshin', 'model', 'mys', 'NoteUser.js')
    ).href
    const { default: NoteUser } = await import(noteUserUrl)
    user = await NoteUser.create(e)
  }
  const mys = user?.mysUsers?.[ltuid]
  if (!mys || typeof user.setMainUid !== 'function' || typeof mys.getUid !== 'function') return []
  const switched = []
  for (const game of GAME_ORDER) {
    const uid = String(mys.getUid(game) || '')
    if (!uid) continue
    if (!user.setMainUid(uid, game, false)) continue
    switched.push({ game, uid })
  }
  if (switched.length && typeof user.save === 'function') {
    await user.save()
  }
  return switched
}
