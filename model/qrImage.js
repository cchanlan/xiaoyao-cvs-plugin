import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const resources = fileURLToPath(new URL('../resources/', import.meta.url))
const scale = 1.2
const width = 422
const height = 478
const px = value => Math.round(value * scale)
const svg = content => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${content}</svg>`)
const color = (value, fallback) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : fallback

/** HTTP 已取得的登录地址在本地编码、合成；不联网上传票据，也不启动浏览器。 */
export async function renderQrImage(data) {
  const url = JSON.parse(data.qrUrlJson)
  if (typeof url !== 'string' || !url.trim() || url.length > 4096) throw new TypeError('二维码地址无效')
  const [{ default: sharp }, qrModule] = await Promise.all([import('sharp'), import('qrcode')])
  const QRCode = qrModule.default || qrModule
  const theme = data.theme || {}
  const primary = color(theme.color, '#536bb4')
  const soft = color(theme.soft, '#edf1fb')
  let base = sharp({ create: { width, height, channels: 4, background: soft } })
  const background = theme.files?.background
  if (background) {
    if (!/^assets\/[a-z0-9-]+\.(?:jpg|png|webp)$/.test(background)) throw new TypeError('背景路径无效')
    const enlargedWidth = Math.round(width * 1.08), enlargedHeight = Math.round(height * 1.08)
    const buffer = await sharp(path.join(resources, 'qrCode', background))
      .resize(enlargedWidth, enlargedHeight, { fit: 'cover', position: 'centre' })
      .extract({ left: Math.floor((enlargedWidth - width) / 2), top: Math.floor((enlargedHeight - height) / 2), width, height })
      .ensureAlpha().png().toBuffer()
    base = sharp(buffer)
  }
  const fontfile = path.join(resources, 'common/font/HYWH-65W.ttf')
  // Explicit bundled font keeps Chinese text available on Windows/Linux without installing system fonts.
  if (!fs.existsSync(fontfile)) throw new Error('扫码字体不可用')
  async function text(value, size, foreground) {
    return sharp({ text: { text: `<span foreground="${foreground}">${value}</span>`, font: `HYWenHei ${size}`, fontfile, dpi: 72, rgba: true } })
      .png().toBuffer({ resolveWithObject: true })
  }
  const [caption, first, second, third, footer, qr] = await Promise.all([
    text('打开米游社 App 扫一扫', 18, primary),
    text('扫一扫', 13, '#728096'), text('确认登录', 13, '#728096'), text('绑定完成', 13, '#728096'),
    text('仅扫描自己发起的二维码 · 请勿转发或代扫', 12, '#5d6e83'),
    QRCode.toBuffer(url, { type: 'png', errorCorrectionLevel: 'M', margin: 4, width: px(288), color: { dark: '#000000ff', light: '#ffffffff' } }),
  ])
  const overlays = []
  const addText = (item, left, top) => overlays.push({ input: item.data, left: Math.round(left), top: Math.round(top) })
  const captionLeft = (width - (caption.info.width + px(22))) / 2
  const footerWidth = footer.info.width + px(34)
  const footerLeft = (width - footerWidth) / 2
  const footerTop = height - px(28)
  let shapes = `<rect width="${width}" height="${height}" fill="#fff" opacity=".17"/>`
  shapes += `<rect x="${px(20)}" y="${px(14)}" width="${px(312)}" height="${px(354)}" rx="${px(16)}" fill="#fff" opacity=".94"/>`
  shapes += `<g transform="translate(${captionLeft},${px(26)}) scale(.8)" fill="none" stroke="${primary}" stroke-width="2" stroke-linecap="round"><path d="M3 8V3h5m8 0h5v5m0 8v5h-5M8 21H3v-5M2 12h20"/></g>`
  shapes += `<rect x="${footerLeft}" y="${footerTop}" width="${footerWidth}" height="${px(18)}" rx="${px(6)}" fill="#fff" opacity=".92"/>`
  shapes += `<g transform="translate(${footerLeft + px(8)},${footerTop + 3}) scale(.65)" fill="none" stroke="${primary}" stroke-width="1.6"><path d="M12 2 21 6v6c0 5-9 10-9 10S3 17 3 12V6zM8 12l3 3 5-6"/></g>`
  addText(caption, captionLeft + px(22), px(26))
  addText(footer, footerLeft + px(26), footerTop + (px(18) - footer.info.height) / 2)
  const steps = [first, second, third]
  const numberImages = await Promise.all([1, 2, 3].map(n => text(String(n), 12, primary)))
  const arrow = await text('›', 13, '#a1aabc')
  const stepWidth = steps.reduce((sum, item) => sum + px(17) + item.info.width, 0) + 2 * (px(16) + arrow.info.width)
  let x = (width - stepWidth) / 2
  const centerY = px(350)
  for (let i = 0; i < steps.length; i++) {
    shapes += `<circle cx="${x + px(7)}" cy="${centerY}" r="${px(7)}" fill="${soft}"/>`
    addText(numberImages[i], x + px(7) - numberImages[i].info.width / 2, centerY - numberImages[i].info.height / 2)
    addText(steps[i], x + px(17), centerY - steps[i].info.height / 2)
    x += px(17) + steps[i].info.width
    if (i < steps.length - 1) { addText(arrow, x + px(8), centerY - arrow.info.height / 2); x += px(16) + arrow.info.width }
  }
  return base.composite([{ input: svg(shapes), left: 0, top: 0 }, { input: qr, left: px(32), top: px(48) }, ...overlays])
    .flatten({ background: '#fff' }).toColourspace('srgb').jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()
}

/** 仅本地出图失败时回退；发送/扫码/授权失败不会换一张新码。 */
export async function renderQrWithFallback(data, { renderDirect = renderQrImage, renderPuppeteer, onFallback = () => {} }) {
  try {
    const image = await renderDirect(data)
    if (!Buffer.isBuffer(image) || !image.length) throw new Error('本地出图无结果')
    return { mode: 'http', image }
  } catch {
    onFallback()
    return { mode: 'pup', image: await renderPuppeteer(data) }
  }
}
