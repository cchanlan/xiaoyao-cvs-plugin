import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const defaultDirectory = fileURLToPath(new URL('../data/devices/', import.meta.url))
const pending = new Map()
const APP_VERSION = '2.73.1'

export class DeviceBindingError extends Error {
  constructor(stage, code) {
    super(`${stage}${Number.isFinite(code) ? ` (${code})` : ''}`)
    this.name = 'DeviceBindingError'
    this.stage = stage
    this.code = code
  }
}

function accountKey(value) {
  const id = String(value || '')
  if (!/^\d+$/.test(id)) throw new DeviceBindingError('账号信息不完整')
  return id
}

export function getCookieAccount(cookie = '') {
  return /(?:^|[;&\s])(?:ltuid(?:_v2)?|stuid|account_id(?:_v2)?|uid)=(\d+)(?=[;&\s]|$)/.exec(cookie)?.[1] || ''
}

export function createDeviceProfile(deviceId = randomUUID()) {
  if (!/^[a-zA-Z0-9_-]{5,128}$/.test(deviceId)) throw new DeviceBindingError('设备信息无效')
  return {
    device_id: deviceId.toUpperCase(),
    device_name: 'iPhone',
    device_model: 'iPhone12,5',
    os_version: '17.0.2',
    platform: 'iOS',
    seed_id: randomBytes(8).toString('hex'),
    registration_id: randomBytes(10).toString('hex').slice(0, 19),
  }
}

export function getBoundDevice(accountId, directory = defaultDirectory) {
  const id = accountKey(accountId)
  const file = path.join(directory, `${id}.json`)
  if (!fs.existsSync(file)) return null
  let device
  try { device = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { throw new DeviceBindingError('读取设备记录失败') }
  if (device.account_id !== id || !device.device_id || !device.seed_id || !device.registration_id || !device.device_fp || !device.bound_at) {
    throw new DeviceBindingError('设备记录不完整')
  }
  createDeviceProfile(device.device_id)
  return device
}

/** 与 genshin 的查询设备一致；同一通行证下的所有角色共用一台设备。 */
async function getGenshinDevice(accountId) {
  const file = path.join(process.cwd(), 'plugins/genshin/model/mys/MysUser.js')
  if (!fs.existsSync(file)) return ''
  const { default: MysUser } = await import(pathToFileURL(file).href)
  const user = await MysUser.create(accountId)
  return user?.device || ''
}

export function getDeviceHeaders(device) {
  if (!device?.device_id || !device?.device_fp) return {}
  return {
    'x-rpc-device_id': device.device_id,
    'x-rpc-device_fp': device.device_fp,
    'x-rpc-device_name': device.device_name,
    'x-rpc-device_model': device.device_model,
  }
}

async function requestJson(url, body, headers, stage, fetchImpl) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal })
    if (!response.ok) throw new DeviceBindingError(stage, response.status)
    const result = await response.json()
    if (result?.retcode !== 0 && result?.retcode !== '0') throw new DeviceBindingError(stage, Number(result?.retcode))
    return result
  } catch (error) {
    // 请求异常可能包含 Cookie，统一转换为不含凭据的业务错误。
    if (error instanceof DeviceBindingError) throw error
    throw new DeviceBindingError(stage)
  } finally { clearTimeout(timer) }
}

function saveDevice(accountId, device, directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = path.join(directory, `${accountId}.json`)
  const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`
  try {
    fs.writeFileSync(temporary, JSON.stringify(device, null, 2) + '\n', { mode: 0o600 })
    fs.renameSync(temporary, file)
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary)
  }
}

/** 扫码/手动绑定后登记设备；所有接口确认成功才持久化，不影响 CK 的正常绑定。 */
export async function bindAccountDevice(accountId, cookie, options = {}) {
  const id = accountKey(accountId)
  if (getCookieAccount(cookie) !== id) throw new DeviceBindingError('设备与登录账号不匹配')
  const directory = options.directory || defaultDirectory
  const key = path.resolve(directory, id)
  if (pending.has(key)) return pending.get(key)
  const task = (async () => {
    const previous = getBoundDevice(id, directory)
    const hostDevice = await (options.getHostDevice || getGenshinDevice)(id)
    const device = previous ? { ...previous } : createDeviceProfile(hostDevice || undefined)
    // 用户在宿主更换设备时跟随当前查询设备，避免登记与查询使用两个 ID。
    if (hostDevice && hostDevice.toUpperCase() !== device.device_id) Object.assign(device, createDeviceProfile(hostDevice))
    const fetchImpl = options.fetch || (await import('node-fetch')).default
    const headers = {
      'Content-Type': 'application/json',
      'x-rpc-client_type': '1',
      'x-rpc-app_version': APP_VERSION,
      'x-rpc-device_id': device.device_id,
      'x-rpc-device_name': device.device_name,
      'x-rpc-device_model': device.device_model,
      'x-rpc-sys_version': device.os_version,
      'x-rpc-channel': 'appstore',
      'User-Agent': `Mozilla/5.0 (iPhone; CPU iPhone OS 17_0_2 like Mac OS X) miHoYoBBS/${APP_VERSION}`,
      Referer: 'https://act.mihoyo.com/',
      Origin: 'https://act.mihoyo.com',
    }
    // 与 genshin 国内查询的指纹参数保持一致，重启后仍可由同一设备 ID 取回指纹。
    const extFields = { proxyStatus: '0', accelerometer: '-0.159515x-0.830887x-0.682495', ramCapacity: '3746', IDFV: device.device_id, gyroscope: '-0.191951x-0.112927x0.632637', isJailBreak: '0', model: device.device_model, ramRemain: '115', chargeStatus: '1', networkType: 'WIFI', vendor: '--', osVersion: device.os_version, batteryStatus: '50', screenSize: '414×896', cpuCores: '6', appMemory: '55', romCapacity: '488153', romRemain: '157348', cpuType: 'CPU_TYPE_ARM64', magnetometer: '-84.426331x-89.708435x-37.117889' }
    const fp = await requestJson('https://public-data-api.mihoyo.com/device-fp/api/getFp', {
      app_name: 'bbs_cn', device_id: device.device_id, platform: '1',
      seed_id: device.seed_id, seed_time: String(Date.now()),
      ext_fields: JSON.stringify(extFields), device_fp: device.device_fp || '38d7ee834d1e9',
    }, headers, '获取设备指纹失败', fetchImpl)
    if (Number(fp.data?.code) !== 200 || !fp.data?.device_fp) throw new DeviceBindingError('获取设备指纹失败', Number(fp.data?.code))
    device.device_fp = fp.data.device_fp
    const authHeaders = { ...headers, Cookie: cookie, ...getDeviceHeaders(device) }
    const params = { app_version: APP_VERSION, device_id: device.device_id, device_name: device.device_name, os_version: device.os_version, platform: device.platform, registration_id: device.registration_id }
    await requestJson('https://bbs-api.miyoushe.com/apihub/api/deviceLogin', params, authHeaders, '设备登录失败', fetchImpl)
    await requestJson('https://bbs-api.miyoushe.com/apihub/api/saveDevice', params, authHeaders, '保存设备失败', fetchImpl)
    device.account_id = id
    device.bound_at = new Date().toISOString()
    saveDevice(id, device, directory)
    return device
  })()
  pending.set(key, task)
  try { return await task } finally { if (pending.get(key) === task) pending.delete(key) }
}
