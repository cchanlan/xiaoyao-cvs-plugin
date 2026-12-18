import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { bindAccountDevice, createDeviceProfile, getBoundDevice, getCookieAccount, getDeviceHeaders, DeviceBindingError } from '../model/deviceBinding.js'

const ACCOUNT = '12345'
const COOKIE = `ltoken=private-token;ltuid=${ACCOUNT};cookie_token=private-cookie;`
function fixture(t, extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoyao-device-'))
  t.after(() => { for (const name of fs.readdirSync(directory)) fs.unlinkSync(path.join(directory, name)); fs.rmdirSync(directory) })
  const calls = []
  const options = { directory, getHostDevice: async () => 'existing-device-id', fetch: async (url, request) => {
    const call = { url, ...request, body: JSON.parse(request.body) }
    calls.push(call)
    const data = url.includes('/getFp') ? { code: 200, device_fp: '38d7ee834abcd' } : {}
    return { ok: true, json: async () => ({ retcode: 0, data }) }
  }, ...extra }
  return { directory, calls, options }
}

test('登记与查询沿用宿主设备，三步使用同一设备 ID，公开指纹请求不带 Cookie', async t => {
  const h = fixture(t)
  const device = await bindAccountDevice(ACCOUNT, COOKIE, h.options)
  assert.equal(h.calls.length, 3)
  assert.deepEqual(h.calls.map(c => c.url.split('/').at(-1)), ['getFp', 'deviceLogin', 'saveDevice'])
  for (const call of h.calls) {
    assert.equal(call.headers['x-rpc-device_id'], device.device_id)
    assert.equal(call.body.device_id, device.device_id)
    assert.equal(device.device_id, 'EXISTING-DEVICE-ID')
  }
  assert.equal(h.calls[0].headers.Cookie, undefined)
  assert.equal(JSON.parse(h.calls[0].body.ext_fields).IDFV, device.device_id)
  for (const call of h.calls.slice(1)) {
    assert.equal(call.headers.Cookie, COOKIE)
    assert.equal(call.headers['x-rpc-device_fp'], device.device_fp)
  }
  assert.deepEqual(getBoundDevice(ACCOUNT, h.directory), device)
  assert.doesNotMatch(fs.readFileSync(path.join(h.directory, `${ACCOUNT}.json`), 'utf8'), /private-token|private-cookie|ltoken|stoken|Cookie/)
})

test('重复扫码和重新加载模块后继续复用固定设备及注册标识', async t => {
  const h = fixture(t, { getHostDevice: async () => '' })
  const first = await bindAccountDevice(ACCOUNT, COOKIE, h.options)
  const { bindAccountDevice: reloaded } = await import(`../model/deviceBinding.js?reload=${Date.now()}`)
  const second = await reloaded(ACCOUNT, COOKIE, h.options)
  for (const key of ['device_id', 'device_fp', 'seed_id', 'registration_id']) assert.equal(first[key], second[key])
  assert.equal(fs.readdirSync(h.directory).length, 1)
})

test('不同账号设备隔离，不按 QQ 或当前主 UID 混用设备', async t => {
  const h = fixture(t, { getHostDevice: async () => '' })
  const a = await bindAccountDevice(ACCOUNT, COOKIE, h.options)
  const b = await bindAccountDevice('67890', 'ltuid=67890;cookie_token=another;', h.options)
  assert.notEqual(a.device_id, b.device_id)
  assert.equal(getBoundDevice(ACCOUNT, h.directory).account_id, ACCOUNT)
  assert.equal(getBoundDevice('67890', h.directory).account_id, '67890')
})

test('同账号并发扫码只执行一套设备登记', async t => {
  const h = fixture(t)
  const devices = await Promise.all(Array.from({ length: 4 }, () => bindAccountDevice(ACCOUNT, COOKIE, h.options)))
  assert.equal(h.calls.length, 3)
  assert.ok(devices.every(d => d.device_id === devices[0].device_id))
})

for (const [stage, retcode] of [['getFp', -5003], ['deviceLogin', 10001], ['saveDevice', -5003]]) {
  test(`${stage} 返回 ${retcode} 时不报告成功、不落盘、不继续下一步`, async t => {
    const h = fixture(t)
    const normal = h.options.fetch
    h.options.fetch = async (url, request) => {
      const response = await normal(url, request)
      return url.endsWith(`/${stage}`) ? { ok: true, json: async () => ({ retcode }) } : response
    }
    await assert.rejects(bindAccountDevice(ACCOUNT, COOKIE, h.options), error => error instanceof DeviceBindingError && error.code === retcode)
    assert.equal(h.calls.length, ['getFp', 'deviceLogin', 'saveDevice'].indexOf(stage) + 1)
    assert.equal(getBoundDevice(ACCOUNT, h.directory), null)
  })
}

for (const invalid of [{ retcode: 0, data: { code: 500, device_fp: 'bad' } }, { retcode: 0, data: { code: 200 } }, { retcode: null, data: { code: 200, device_fp: '38d7ee834abcd' } }, {}]) {
  test(`指纹响应不完整不继续登记：${JSON.stringify(invalid)}`, async t => {
    const h = fixture(t, { fetch: async () => ({ ok: true, json: async () => invalid }) })
    await assert.rejects(bindAccountDevice(ACCOUNT, COOKIE, h.options), DeviceBindingError)
    assert.equal(fs.readdirSync(h.directory).length, 0)
  })
}

test('登记失败保留已有成功记录，随后可重试', async t => {
  const h = fixture(t)
  const first = await bindAccountDevice(ACCOUNT, COOKIE, h.options)
  const normal = h.options.fetch
  h.options.fetch = async () => { throw Error(`request failed Cookie: ${COOKIE}`) }
  await assert.rejects(bindAccountDevice(ACCOUNT, COOKIE, h.options), error => !/private-token|Cookie|cookie_token/.test(error.message))
  assert.deepEqual(getBoundDevice(ACCOUNT, h.directory), first)
  h.options.fetch = normal
  assert.equal((await bindAccountDevice(ACCOUNT, COOKIE, h.options)).device_id, first.device_id)
})

test('账号不匹配及路径注入被拒绝，不发送请求', async t => {
  const h = fixture(t)
  await assert.rejects(bindAccountDevice('67890', COOKIE, h.options), /不匹配/)
  await assert.rejects(bindAccountDevice('../12345', COOKIE, h.options), /不完整/)
  assert.equal(h.calls.length, 0)
})

test('损坏设备记录不会被默默覆盖成一台新设备', async t => {
  const h = fixture(t)
  const file = path.join(h.directory, `${ACCOUNT}.json`)
  fs.writeFileSync(file, '{broken')
  await assert.rejects(bindAccountDevice(ACCOUNT, COOKIE, h.options), /读取设备记录失败/)
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken')
  assert.equal(h.calls.length, 0)
})

test('宿主主动更换设备后，跟随当前设备重新登记', async t => {
  const h = fixture(t)
  await bindAccountDevice(ACCOUNT, COOKIE, h.options)
  h.options.getHostDevice = async () => 'changed-host-device'
  const device = await bindAccountDevice(ACCOUNT, COOKIE, h.options)
  assert.equal(device.device_id, 'CHANGED-HOST-DEVICE')
  assert.equal(h.calls.at(-1).body.device_id, device.device_id)
})

test('无宿主环境能生成独立设备，兼容 Cookie v2 账号字段', () => {
  assert.notEqual(createDeviceProfile().device_id, createDeviceProfile().device_id)
  assert.equal(getCookieAccount('ltuid_v2=12345; cookie_token_v2=secret'), ACCOUNT)
  assert.equal(getCookieAccount('stoken=secret&uid=12345&mid=mid'), ACCOUNT)
  assert.equal(getCookieAccount('ltuid=undefined;'), '')
  assert.deepEqual(getDeviceHeaders(null), {})
})

const stripImports = source => source.replace(/^import\b[\s\S]*?from\s+['"][^'"]+['"];?\r?$/gm, '')
const source = fs.readFileSync(new URL('../model/user.js', import.meta.url), 'utf8')
function userHarness({ failure = false, userId = 'member-openid-123' } = {}) {
  const saved = {}, replies = [], calls = [], logs = []
  const e = { user_id: userId, raw_message: 'stoken=private-token', sk: new Map([['stuid', ACCOUNT], ['stoken', 'v2_secret'], ['mid', 'own-mid']]), reply: async value => { replies.push(value) } }
  const device = { device_id: 'EXISTING-DEVICE-ID', device_fp: '38d7ee834abcd' }
  const context = vm.createContext({ process: { cwd: () => '/virtual' }, fs, pathToFileURL: () => {}, isV3: true, YAML: {}, lodash: {}, utils: {}, Data: { readJSON: () => ({}) }, gsCfg: { getfileYaml: () => ({}), saveBingStoken: (qq, data) => { assert.equal(qq, userId); Object.assign(saved, data) } }, logger: { mark: value => logs.push(value), warn: value => logs.push(value), error: value => logs.push(value) }, bindAccountDevice: async (id, cookie) => { calls.push('device'); assert.equal(id, ACCOUNT); assert.equal(cookie.includes('ltoken=real-ltoken'), true); if (failure) throw new DeviceBindingError('保存设备失败', -5003); return device } })
  vm.runInContext(stripImports(source).replace('export default class user', 'globalThis.User = class user'), context)
  const user = new context.User(e)
  user.getDataList = name => [{ name }]
  user.getData = async (type, data) => {
    if (type === 'getLtoken') return { data: { ltoken: 'real-ltoken' } }
    calls.push(data.name)
    return { retcode: 0, data: { list: data.name === '原神' ? [{ game_uid: '100000001', region_name: '天空岛', region: 'cn_gf01' }, { game_uid: '500000002', region_name: '世界树', region: 'cn_qd01' }] : [{ game_uid: '100000003', region_name: '星穹列车', region: 'prod_gf_cn' }] } }
  }
  return { user, saved, replies, calls, logs }
}

test('扫码后原神多区与星铁每个 UID 都保存设备，先登记再查角色', async () => {
  const h = userHarness()
  assert.equal(await h.user.seachUid({ data: { cookie_token: 'own-cookie' } }), true)
  assert.equal(Object.keys(h.saved).length, 3)
  for (const record of Object.values(h.saved)) {
    assert.equal(record.stuid, ACCOUNT)
    assert.equal(record.device_id, 'EXISTING-DEVICE-ID')
    assert.equal(record.device_fp, '38d7ee834abcd')
    assert.equal(record.userId, 'member-openid-123')
  }
  assert.deepEqual(h.calls, ['device', '崩坏星穹铁道', '原神'])
  assert.match(h.replies[0], /查询设备已绑定/)
})

test('设备失败保留全部 UID 凭据，文本回复适用于 QQBot 群、频道、私聊及普通 QQ', async () => {
  for (const userId of ['group-openid-member', 'channel-user-openid', 'private-openid', '123456789']) {
    const h = userHarness({ failure: true, userId })
    assert.equal(await h.user.seachUid({ data: { cookie_token: 'own-cookie' } }), true)
    assert.equal(Object.keys(h.saved).length, 3)
    assert.match(h.replies[0], /设备登记未成功/)
    assert.doesNotMatch(h.replies[0], /查询设备已绑定/)
    assert.ok(Object.values(h.saved).every(record => !record.device_id))
    assert.doesNotMatch(h.logs.join('\n'), /own-cookie|real-ltoken|v2_secret/)
  }
})

const apiSource = fs.readFileSync(new URL('../model/mys/mihoyoApi.js', import.meta.url), 'utf8')
test('后续请求按当前凭据账号选择设备，不回退到其他账号', () => {
  const device = { device_id: 'OWN-DEVICE-ID', device_fp: '38d7ee834abcd', device_name: 'iPhone', device_model: 'iPhone12,5' }
  const context = vm.createContext({ process: { cwd: () => '/virtual' }, utils: { randomString: () => 'random' }, _: { random: () => 5 }, getCookieAccount, getDeviceHeaders, getBoundDevice: id => id === ACCOUNT ? device : null, logger: { warn() {} } })
  vm.runInContext(stripImports(apiSource).replace('export default class miHoYoApi', 'globalThis.Api = class miHoYoApi'), context)
  const api = Object.create(context.Api.prototype)
  api.cookie = COOKIE
  assert.equal(api.getHeaders(null, 'default')['x-rpc-device_fp'], device.device_fp)
  api.cookie = 'ltuid=67890;cookie_token=other;'
  assert.equal(api.getHeaders(null, 'default')['x-rpc-device_fp'], undefined)
})
