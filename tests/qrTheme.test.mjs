import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { selectQrTheme, createQrRenderData } from '../model/qrTheme.js'

const root = fileURLToPath(new URL('../resources/qrCode/', import.meta.url))
const themes = JSON.parse(fs.readFileSync(path.join(root, 'themes.json'), 'utf8'))
const fixture = [
  { id: 'first', files: { background: 'assets/first.jpg' } },
  { id: 'last', files: { background: 'assets/last.jpg' } },
]
for (const [i, theme] of themes.entries()) {
  test(`本地背景可用：${theme.id}`, () => {
    const selected = selectQrTheme({ random: () => (i + 0.25) / themes.length })
    assert.equal(selected.id, theme.id)
    assert.deepEqual(selected.files, { background: theme.files.background })
    assert.notEqual(selected.files, theme.files)
  })
}
test('六张独立背景，不再依赖角色立绘', () => {
  assert.equal(themes.length, 6)
  assert.equal(new Set(themes.map(t => t.files.background)).size, 6)
  assert.ok(themes.every(t => !t.files.character))
})
test('随机边界与异常数值不会返回空主题', () => {
  for (const value of [0, -1, NaN, Infinity]) assert.equal(selectQrTheme({ themeList: fixture, random: () => value, exists: () => true }).id, 'first')
  for (const value of [0.99999, 1, 2]) assert.equal(selectQrTheme({ themeList: fixture, random: () => value, exists: () => true }).id, 'last')
})
test('缺失背景自动跳过', () => {
  assert.equal(selectQrTheme({ themeList: fixture, random: () => 0, exists: f => !f.endsWith('first.jpg') }).id, 'last')
})
test('全部素材缺失或列表无效仍可生成二维码', () => {
  for (const themeList of [[], null, {}, themes]) {
    const data = createQrRenderData('https://example.invalid/?ticket=INVALID', { themeList, exists: () => false })
    assert.equal(data.theme.id, 'default')
    assert.deepEqual(data.theme.files, {})
    assert.equal(JSON.parse(data.qrUrlJson), 'https://example.invalid/?ticket=INVALID')
  }
})
test('拒绝背景路径穿越、绝对路径和外部图片', () => {
  for (const background of ['../secret.jpg', '/tmp/private.jpg', 'C:/private.jpg', 'https://example.invalid/a.jpg', 'assets/../private.jpg']) {
    assert.equal(selectQrTheme({ themeList: [{ files: { background } }], exists: () => true }).id, 'default')
  }
})
test('选择不会修改原始元数据', () => {
  const original = JSON.stringify(themes)
  selectQrTheme({ random: () => 0 }).files.background = 'changed'
  assert.equal(JSON.stringify(themes), original)
})

test('二维码地址逐字保留，不丢失&、引号、中文或换行', () => {
  for (const url of ['https://example.invalid/?a=1&b=2#fragment', 'https://example.invalid/?q="原神"&x=\'hello\'', 'https://example.invalid/?x=</script><script>INVALID</script>', 'https://example.invalid/?x=\u2028\u2029\n']) {
    const data = createQrRenderData(url)
    assert.equal(JSON.parse(data.qrUrlJson), url)
    assert.ok(!data.qrUrlJson.includes('</script>'))
    assert.ok(!data.qrUrlJson.includes('\u2028'))
    assert.ok(!data.qrUrlJson.includes('\u2029'))
  }
})

test('无效二维码地址明确失败，不生成空白码', () => {
  for (const url of [undefined, null, '', ' ', 123]) assert.throws(() => createQrRenderData(url))
})
