/**
 * 在 genshin 确认删除后，同步清理它回复中点名的 UID。
 * 删除前记录 UID 的准确属主；禁止从默认账号或旧文件猜测通行证。
 * 等待 9 秒供小火花读取删除指纹，期间重新绑定的账号和凭据必须保留。
 * 绑定库及内存缓存交给 genshin 自己维护，不再绕过模型直接删数据库行。
 */

import plugin from '../../../lib/plugins/plugin.js'
import fs from 'node:fs'
import YAML from 'yaml'
import gsCfg from '../model/gsCfg.js'
import { pathToFileURL } from 'node:url'

const _path = process.cwd()

/**
 * 清 yaml 前的等待时间。必须大于 xhh-TL delCkHook 的轮询上限（8s），
 * 保证它先读到 stoken 记下指纹。改这里前先确认对方的 POLL_MAX_MS。
 */
const XHH_GRACE_MS = 9000

/** 动态 import genshin 的模块，取不到（没装 / 路径变了）返回 null */
async function loadGenshin(relPath) {
	try {
		let mod = await import(pathToFileURL(`${_path}/plugins/genshin/${relPath}`).href)
		return mod?.default || null
	} catch (err) {
		return null
	}
}

/** 清除本次已删除 UID 的注册/旧迁移文件残留，不直接修改账号行。 */
async function purgeGenshinUser(qq, deadUids) {
	let fixed = false

	// 原生命令已维护 mysUsers/ltuids；这里只清回复中已删除 UID 的注册残留。
	// 必须经 NoteUser 保存，避免直接 SQL 留下仍指向旧账号的内存对象。
	try {
		const NoteUser = await loadGenshin('model/mys/NoteUser.js')
		const user = NoteUser && await NoteUser.create(qq)
		let changed = false
		for (const ds of Object.values(user?._games || {})) {
			if (ds.uid && deadUids.has(String(ds.uid))) {
				ds.uid = ''
				changed = true
			}
			for (const uid of Object.keys(ds.data || {})) {
				if (deadUids.has(String(uid))) {
					delete ds.data[uid]
					changed = true
				}
			}
		}
		if (changed) {
			await user.save()
			fixed = true
		}
	} catch (err) {
		logger.debug(`[xiaoyao][删除ck同步] 清理 UID 残留失败: ${err?.message}`)
	}

	// 旧迁移文件的两个位置也仅清理本次被删 UID，防止旧版本回灌。
	for (const rel of [`data/MysCookie/${qq}.yaml`, `temp/MysCookieBak/${qq}.yaml`]) {
		try {
			let file = `${_path}/${rel}`
			if (!fs.existsSync(file)) continue
			let raw = YAML.parse(fs.readFileSync(file, 'utf-8')) || {}
			let changed = false
			for (let uid of Object.keys(raw)) {
				if (deadUids.has(String(uid))) {
					delete raw[uid]
					changed = true
				}
			}
			if (!changed) continue
			if (Object.keys(raw).length) {
				fs.writeFileSync(file, YAML.stringify(raw), 'utf8')
			} else {
				fs.unlinkSync(file)
			}
			logger.mark(`[xiaoyao][删除ck同步] 已清理 ${rel} 残留`)
			fixed = true
		} catch (err) {
			logger.debug(`[xiaoyao][删除ck同步] 清理 ${rel} 失败: ${err?.message}`)
		}
	}

	return fixed
}

export class DelCkSync extends plugin {
	constructor() {
		super({
			name: '[xiaoyao]删除ck同步',
			dsc: 'genshin #删除ck 后，把本插件 yaml 与 genshin 的残留一起清掉',
			event: 'message',
			// 必须小于 genshin 用户绑定插件的 priority(300)，确保本钩子先跑、先挂上劫持
			priority: 290,
			rule: [
				{
					reg: /^#?(原神|星铁|绝区零)?删除c(oo)?k(ie)?$/i,
					fnc: 'onDelCk',
				},
			],
		})
	}

	async onDelCk(e) {
		const qq = e.user_id
		try {
			const data = await gsCfg.getUserStoken(qq)
			// 本插件没绑过 stoken，没什么可清的
			if (!Object.keys(data || {}).length) return false

			// 删除前的实时绑定才是 UID 属主依据，不能在删除后回退到另一个主账号。
			const snapshot = { owners: {}, credentials: data }
			const NoteUser = await loadGenshin('model/mys/NoteUser.js')
			if (NoteUser) {
				const user = await NoteUser.create(e)
				for (const [ltuid, mys] of Object.entries(user.mysUsers || {})) {
					if (!mys?.ck) continue
					for (const list of Object.values(mys.uids || {})) {
						if (Array.isArray(list)) for (const uid of list) snapshot.owners[String(uid)] = String(ltuid)
					}
				}
			} else {
				for (const [uid, entry] of Object.entries(data)) {
					if (entry?.stuid) snapshot.owners[uid] = String(entry.stuid)
				}
			}
			const self = this
			let scheduled = false
			const originReply = e.reply
			e.reply = function (...args) {
				try {
					const uids = self._parseDeletedUids(self._toText(args[0]))
					if (uids.length && !scheduled) {
						scheduled = true
						logger.mark(`[xiaoyao][删除ck同步] 读到 genshin 删除结果: ${uids.join(',')}`)
						// 清理由原生 reply 发出，避免再进本函数
						setTimeout(() => self._clean(e, originReply, qq, uids, snapshot).catch(err => {
							logger.error(`[xiaoyao][删除ck同步] 清理失败: ${err?.name || 'Error'}`)
						}), XHH_GRACE_MS)
					}
				} catch (err) {
					logger.debug(`[xiaoyao][删除ck同步] 解析回复失败: ${err?.message}`)
				}
				// 原样透传，不影响 genshin 正常发消息
				return originReply.apply(this, args)
			}
		} catch (err) {
			logger.debug(`[xiaoyao][删除ck同步] 挂载失败: ${err?.message}`)
		}
		// 放行，让 genshin 继续执行真正的删除逻辑
		return false
	}

	/** 把回复内容转成纯文本（可能是字符串 / 数组 / segment 对象） */
	_toText(msg) {
		if (!msg) return ''
		if (typeof msg === 'string') return msg
		if (Array.isArray(msg)) return msg.map(m => this._toText(m)).join('\n')
		if (typeof msg === 'object') {
			if (typeof msg.text === 'string') return msg.text
			if (typeof msg.message === 'string') return msg.message
			if (Array.isArray(msg.message)) return this._toText(msg.message)
			if (msg.data) return this._toText(msg.data)
		}
		return ''
	}

	/**
	 * 从 genshin 的删除结果里解析被删的 uid
	 * 文案形如：
	 *   绑定Cookie已删除
	 *   【原神】:168927589
	 *   【星穹铁道】:109836190
	 */
	_parseDeletedUids(text) {
		if (!text || !/Cookie已删除/.test(text)) return []
		const uids = []
		for (const line of text.split(/\r?\n/)) {
			const match = line.match(/^\s*【(?:原神|星穹铁道|星铁|绝区零)】\s*[:：]\s*([\d,，、\s]+)\s*$/)
			if (match) uids.push(...(match[1].match(/\b\d{8,10}\b/g) || []))
		}
		return [...new Set(uids)]
	}

	/**
	 * 清理被删账号
	 *
	 * 两件事都要做，且**互不依赖**：
	 *  - 清本插件 yaml 里对应的条目（可能本来就没了，那就什么都不用清）
	 *  - 补删 genshin 侧的残留（它自己的 #删除ck 不做这步，账号会「删了又活」）
	 *
	 * ⚠️ 不能因为「yaml 没清到东西」就整体 return —— 那样 genshin 的残留永远补不掉。
	 */
	async _clean(e, reply, qq, uids, snapshot = { owners: {}, credentials: {} }) {
		const deadUids = new Set(uids.map(String))
		const data = await gsCfg.getUserStoken(qq)

		// 延迟期间重新扫码/绑定的账号属于新状态，不执行旧删除任务。
		const NoteUser = await loadGenshin('model/mys/NoteUser.js')
		const user = NoteUser && await NoteUser.create(qq)
		for (const uid of deadUids) {
			const sid = snapshot.owners[uid]
			const before = snapshot.credentials[uid]
			const current = data[uid]
			const rebound = sid && user?.mysUsers?.[sid]?.ck
			const replaced = current && (!before || JSON.stringify(current) !== JSON.stringify(before))
			if (rebound || replaced) deadUids.delete(uid)
		}
		if (!deadUids.size) return

		// 只删除 genshin 结果明确列出的 UID，不按 stuid 扩散到其他条目。
		const removed = []
		for (const uid of Object.keys(data || {})) {
			if (deadUids.has(String(uid))) {
				delete data[uid]
				removed.push(uid)
			}
		}
		if (removed.length) gsCfg.replaceStoken(qq, data)

		// ② 补删 genshin 侧残留（与 yaml 是否清到东西无关）
		const fixed = await purgeGenshinUser(qq, deadUids)

		if (removed.length) {
			logger.mark(`[xiaoyao][删除ck同步] qq:${qq} 已清理 yaml uid: ${removed.join(',')}`)
			await reply.call(e, `米游社凭证已一并删除：${removed.join('、')}`)
		} else if (fixed) {
			logger.mark(`[xiaoyao][删除ck同步] qq:${qq} yaml 无对应条目，已补删 genshin 残留`)
		}
	}
}
