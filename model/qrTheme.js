import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const resourceRoot = fileURLToPath(new URL('../resources/qrCode/', import.meta.url))
const fallbackTheme = { id: 'default', color: '#536bb4', soft: '#edf1fb', files: {} }
let themes = []
try {
  const parsed = JSON.parse(fs.readFileSync(path.join(resourceRoot, 'themes.json'), 'utf8'))
  if (Array.isArray(parsed)) themes = parsed
} catch {
  // 主题素材属于可选展示资源；不可用时仍然允许生成登录二维码。
}

function safeAsset(file) {
  return typeof file === 'string' && /^assets\/[a-z0-9-]+\.(?:png|jpg|webp)$/.test(file)
}

function pick(items, random) {
  const value = Number(random())
  const fraction = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
  return items[Math.min(items.length - 1, Math.floor(fraction * items.length))]
}

/** 每次出码随机选择一张本地官方场景背景；素材缺失不阻断登录。 */
export function selectQrTheme({ themeList = themes, random = Math.random, exists = fs.existsSync, root = resourceRoot } = {}) {
  const available = (Array.isArray(themeList) ? themeList : []).filter(theme =>
    safeAsset(theme?.files?.background) && exists(path.join(root, theme.files.background)))
  if (!available.length) return { ...fallbackTheme, files: {} }
  const theme = pick(available, random)
  return { ...fallbackTheme, ...theme, files: { background: theme.files.background } }
}

/** 以 JSON 字符串嵌入脚本，保留 &/引号/中文，防止 </script> 提前结束。 */
export function createQrRenderData(url, options) {
  if (typeof url !== 'string' || !url.trim()) throw new TypeError('二维码地址为空')
  return {
    theme: selectQrTheme(options),
    qrUrlJson: JSON.stringify(url).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'),
  }
}
