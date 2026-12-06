import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import YAML from 'yaml'

const hookSource = fs.readFileSync(new URL('../apps/delCkSync.js', import.meta.url), 'utf8')
const cfgSource = fs.readFileSync(new URL('../model/gsCfg.js', import.meta.url), 'utf8')
const stripImports = source => source.replace(/^import\b[\s\S]*?from\s+['"][^'"]+['"];?\r?$/gm, '')
const clone = value => JSON.parse(JSON.stringify(value))
const A = '149205998', B = '102515702', C = '100780664', QQ = '123456789'
function harness({ data = { [A]: { stuid: '11', stoken: 'old-a' }, [B]: { stuid: '22', stoken: 'old-b' }, [C]: { stuid: '22', stoken: 'old-b' } }, available = true } = {}) {
  let store = clone(data), writes = 0, saves = 0
  const timers = [], replies = [], imports = [], files = new Map()
  const user = { mysUsers: { '11': { ck: 'account-a', uids: { gs: [A] } }, '22': { ck: 'account-b', uids: { gs: [B], sr: [C] } } }, _games: {}, async save() { saves++ } }
  const gsCfg = { async getUserStoken() { return clone(store) }, replaceStoken(qq, value) { writes++; store = clone(value) }, getBingLtuid() { throw new Error('Must not guess from historical main account') } }
  const fakeFs = { existsSync: path => files.has(path), readFileSync: path => files.get(path), writeFileSync: (path, value) => files.set(path, value), unlinkSync: path => files.delete(path) }
  const context = vm.createContext({ plugin: class { constructor(config) { Object.assign(this, config) } }, fs: fakeFs, YAML, gsCfg, pathToFileURL: path => ({ href: path }), process: { cwd: () => '/virtual' }, logger: { mark() {}, debug() {}, error() {} }, setTimeout: (callback, delay) => { timers.push({ callback, delay }); return timers.length }, injectedLoad: async path => { imports.push(path); if (!available) return null; assert.equal(path, 'model/mys/NoteUser.js'); return { create: async () => user } } })
  vm.runInContext(stripImports(hookSource).replace('export class DelCkSync', 'class DelCkSync') + '\nloadGenshin = injectedLoad; globalThis.result = new DelCkSync()', context)
  const hook = context.result
  const event = { user_id: QQ, reply: async function (...args) { replies.push(args); return 17 } }
  return { hook, event, user, timers, replies, files, imports, get data() { return store }, set data(value) { store = clone(value) }, get writes() { return writes }, get saves() { return saves } }
}
async function schedule(h, message = `绑定Cookie已删除\n【原神】:${A}`) {
  assert.equal(await h.hook.onDelCk(h.event), false)
  h.user.mysUsers['11'] = false
  await h.event.reply(message)
  assert.equal(h.timers.length, 1)
  assert.equal(h.timers[0].delay, 9000)
}

test('only the deleted UID is removed when old primary belongs to another account', async () => {
  const h = harness(); await schedule(h); await h.timers[0].callback()
  assert.deepEqual(Object.keys(h.data), [C, B].sort((a,b)=>Number(a)-Number(b)))
  assert.equal(h.data[B].stuid, '22'); assert.ok(h.user.mysUsers['22']); assert.equal(h.writes, 1)
})
test('cleanup never directly imports or destroys UserDB or MysUserDB rows', async () => {
  const h = harness(); await schedule(h); await h.timers[0].callback()
  assert.ok(h.imports.every(path => path === 'model/mys/NoteUser.js'))
})
test('historical source and migration backup preserve every unlisted UID', async () => {
  const h = harness(); for (const path of [`/virtual/data/MysCookie/${QQ}.yaml`, `/virtual/temp/MysCookieBak/${QQ}.yaml`]) h.files.set(path, YAML.stringify({ [A]: {ltuid:'11'}, [B]: {ltuid:'22'}, [C]: {ltuid:'22'} }))
  await schedule(h); await h.timers[0].callback()
  for (const raw of h.files.values()) { const data = YAML.parse(raw); assert.equal(data[A], undefined); assert.ok(data[B] && data[C]) }
})
test('registered UID cleanup uses the live NoteUser and keeps other games/accounts', async () => {
  const h = harness(); h.user._games={gs:{uid:A,data:{[A]:{uid:A},[B]:{uid:B}}},sr:{uid:C,data:{[C]:{uid:C}}}}
  await schedule(h); await h.timers[0].callback()
  assert.equal(h.user._games.gs.uid, ''); assert.equal(h.user._games.gs.data[A],undefined); assert.ok(h.user._games.gs.data[B]); assert.equal(h.user._games.sr.uid,C); assert.equal(h.saves,1)
})
test('genshin success parser includes multiple regions and every game UID', () => {
  const h=harness(); assert.deepEqual(clone(h.hook._parseDeletedUids(`绑定Cookie已删除\n【原神】:149205998, 169927589\n【星穹铁道】：100780664\n【绝区零】:20578040`)), ['149205998','169927589','100780664','20578040'])
})
test('failed deletion or unrelated account numbers cannot schedule deletion', async () => {
  const h=harness(); await h.hook.onDelCk(h.event); await h.event.reply(`删除失败：当前 UID ${A} 无 CK 信息`); await h.event.reply(`绑定Cookie已删除\n账号：${B}`); assert.equal(h.timers.length,0); assert.equal(h.writes,0)
})
test('duplicate success reply schedules the cleanup only once and forwards reply results', async () => {
  const h=harness(); await schedule(h); assert.equal(await h.event.reply(`绑定Cookie已删除\n【原神】:${A}`),17); assert.equal(h.timers.length,1); assert.equal(h.replies.length,2)
})
test('new stoken scanned during the grace period is preserved', async () => {
  const h=harness(); await schedule(h); h.data={...h.data,[A]:{stuid:'11',stoken:'new-login'}}; await h.timers[0].callback(); assert.equal(h.data[A].stoken,'new-login'); assert.equal(h.writes,0)
})
test('an account rebound during the grace period is preserved even with unchanged stoken', async () => {
  const h=harness(); await schedule(h); h.user.mysUsers['11']={ck:'rebound',uids:{gs:[A]}}; await h.timers[0].callback(); assert.ok(h.data[A]); assert.equal(h.writes,0)
})
test('same-account UID absent from native deletion results is never removed implicitly', async () => {
  const h=harness({data:{[A]:{stuid:'11',stoken:'one'},[B]:{stuid:'11',stoken:'one'}}}); await schedule(h); await h.timers[0].callback(); assert.ok(h.data[B]); assert.equal(h.data[A],undefined)
})
test('absence of genshin only permits exact returned UID cleanup', async () => {
  const h=harness({available:false}); await schedule(h); await h.timers[0].callback(); assert.equal(h.data[A],undefined); assert.ok(h.data[B]&&h.data[C])
})
test('no stoken means no reply interception or scheduled mutation', async () => {
  const h=harness({data:{}}); const original=h.event.reply; assert.equal(await h.hook.onDelCk(h.event),false); assert.equal(h.event.reply,original); assert.equal(h.timers.length,0)
})
test('message segments are parsed without dropping the original reply', async () => {
  const h=harness(); await schedule(h,[{type:'text',data:{text:`绑定Cookie已删除\n【原神】:${A}`}}]); await h.timers[0].callback(); assert.equal(h.data[A],undefined); assert.equal(h.replies.length,2)
})
function cfgFor(raw) {
  const context=vm.createContext({fs:{readFileSync(){if(raw instanceof Error)throw raw;return YAML.stringify(raw)}},YAML,isV3:true,process:{cwd:()=>'/virtual'}})
  vm.runInContext(stripImports(cfgSource).replace('export default new GsCfg()', 'globalThis.result = new GsCfg()'),context)
  return context.result
}
test('explicit missing UID must never fall back to the main account', () => { const cfg=cfgFor({[B]:{ltuid:'22',isMain:true}}); assert.equal(cfg.getBingLtuid(QQ,A),'') })
test('exact UID lookup returns only its own ltuid', () => {const cfg=cfgFor({[A]:{ltuid:'11'},[B]:{ltuid:'22',isMain:true}});assert.equal(cfg.getBingLtuid(QQ,A),'11')})
test('only a lookup without a UID can intentionally select the main account', () => {const cfg=cfgFor({[B]:{ltuid:'22',isMain:true}});assert.equal(cfg.getBingLtuid(QQ),'22')})
test('missing historical file fails closed', () => {assert.equal(cfgFor(new Error('missing')).getBingLtuid(QQ,A),'')})

