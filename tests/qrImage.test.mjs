import test from 'node:test'
import assert from 'node:assert/strict'
import { renderQrWithFallback } from '../model/qrImage.js'

const data = { qrUrlJson: JSON.stringify('https://example.invalid/?ticket=INVALID'), theme: { id: 'fontaine' } }
test('HTTP取码后本地出图成功不调用浏览器', async () => {
  let browserCalls = 0
  const image = Buffer.from('image')
  const result = await renderQrWithFallback(data, { renderDirect: async value => { assert.equal(value, data); return image }, renderPuppeteer: async () => { browserCalls++; throw Error('unexpected') } })
  assert.equal(result.mode, 'http'); assert.equal(result.image, image); assert.equal(browserCalls, 0)
})
for (const failure of ['缺依赖', '合成失败', '空结果', '非法结果']) {
  test(`${failure}仅回退一次，保持二维码及主题`, async () => {
    let notices = 0, calls = 0
    const result = await renderQrWithFallback(data, {
      renderDirect: async () => { if (failure === '空结果') return Buffer.alloc(0); if (failure === '非法结果') return null; throw Error(failure) },
      onFallback: () => { notices++ },
      renderPuppeteer: async value => { calls++; assert.equal(value, data); return 'browser-image' },
    })
    assert.equal(result.mode, 'pup'); assert.equal(result.image, 'browser-image'); assert.equal(calls, 1); assert.equal(notices, 1)
  })
}
test('两种出图都失败时传播失败，不循环重试', async () => {
  let calls = 0
  await assert.rejects(renderQrWithFallback(data, { renderDirect: async () => { throw Error('direct') }, renderPuppeteer: async () => { calls++; throw Error('browser') } }), /browser/)
  assert.equal(calls, 1)
})
test('并发请求不串二维码或主题', async () => {
  const inputs = [data, { qrUrlJson: JSON.stringify('https://example.invalid/second'), theme: { id: 'liyue' } }]
  const output = await Promise.all(inputs.map(value => renderQrWithFallback(value, { renderDirect: async input => Buffer.from(input.qrUrlJson), renderPuppeteer: () => { throw Error('unexpected') } })))
  assert.deepEqual(output.map(x => x.image.toString()), inputs.map(x => x.qrUrlJson))
})
