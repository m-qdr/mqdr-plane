// node --test tests/bench_regressions.mjs
// Only the shared UI runs here. No browser, server, serial port or real timers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { setImmediate as flush } from 'node:timers/promises'

const source = readFileSync(new URL('../configurator/bench.js', import.meta.url), 'utf8')

function fixture() {
  let now = 10000
  const timers = new Map()
  // Flush promise continuations between timer callbacks, including adapter replies.
  async function advance(ms) {
    const end = now + ms
    await flush()
    while (timers.size) {
      const [fn, due] = [...timers].sort((a,b) => a[1] - b[1])[0]
      if (due > end) break
      timers.delete(fn)
      now = due
      fn()
      await flush()
    }
    now = end
  }
  const context = {
    window: new EventTarget(), document: Object.assign(new EventTarget(), { hidden:false }),
    Date: class extends Date { static now() { return now } },
    performance: { now: () => now },
    setTimeout(fn, ms) { timers.set(fn, now + ms); return fn },
    clearTimeout(fn) { timers.delete(fn) }
  }
  runInNewContext(source, context, { filename:'bench.js' })
  const el = {}
  const root = {
    set innerHTML(html) {
      for (const [,id] of html.matchAll(/data-id="([^"]+)"/g))
        el[id] = { value:'0', checked:false, disabled:false, textContent:'' }
    },
    querySelector(selector) { return el[selector.match(/data-id=["']([^"']+)/)[1]] }
  }
  const state = {
    ready:true, token:'aaaaaaaa', trim:'150015001500', active:false, channel:0,
    applied:0, busy:false, motor:true, fullRange:true, profile:{mode:'clip',percent:60},
    edges:[1100,1900,1200,1800,1300,1700]
  }
  const commands = [], writes = []
  const ui = context.createBenchController(root, {
    state: () => ({...state}),
    async command(kind, channel, us, token) { commands.push([kind, channel, us, token]) },
    async save(record, token) {
      writes.push([record, token])
      Object.assign(state, { token:'cccccccc', trim:record })
    }
  })
  function report(status) { Object.assign(state, status); ui.update() }
  function disconnect() {
    Object.assign(state, { ready:false, token:'', trim:null, active:false, applied:0 })
    ui.clear()
  }
  report({})
  return { el, commands, writes, ui, report, disconnect, advance }
}

async function saveDuringHold(f) {
  const { el, report, advance, commands } = f
  assert.equal(el.s0.disabled, false)
  el.s0.value = '1523'
  el.s0.oninput()
  await advance(30)
  assert.deepEqual(commands.at(-1), ['HOLD',0,1523,'aaaaaaaa'])
  report({active:true, channel:0, applied:1523})
  assert.equal(el.saveCenters.disabled, false)
  el.saveCenters.onclick()
  await advance(20)
  assert.deepEqual(commands.at(-1), ['STOP',0,0,'aaaaaaaa'])
  assert.deepEqual(f.writes, [])
}

test('clear cancels a center save waiting for STOP before another session appears', async () => {
  const f = fixture()
  await saveDuringHold(f)
  f.disconnect()
  await f.advance(350)
  f.report({ready:true, token:'bbbbbbbb', trim:'151014901510'})
  await f.advance(8500)
  assert.deepEqual(f.writes, [])
  assert.equal(f.ui.busy, false)
  assert.equal(+f.el.s0.value, 1510)
  assert.doesNotMatch(f.el.result.textContent, /Центры сохранены/)
})

test('normal STOP token rotation still permits exactly one save on the same connection', async () => {
  const f = fixture()
  await saveDuringHold(f)
  f.report({active:false, applied:0, token:'bbbbbbbb'})
  await f.advance(500)
  assert.deepEqual(f.writes, [['152315001500','bbbbbbbb']])
  assert.equal(f.ui.busy, false)
})

for (const [channel, applied, button] of [[1,1523,'servoStop'], [3,1600,'motorStop']]) {
  test('second tab sends explicit STOP with the current token on channel ' + channel, async () => {
    const f = fixture()
    f.report({active:true, channel, applied, token:'bbbbbbbb'})
    assert.equal(f.ui.channel, null)
    assert.deepEqual(f.commands, [])
    assert.equal(f.el[button].disabled, false)
    f.el[button].onclick()
    await f.advance(100)
    assert.deepEqual(f.commands, [['STOP',channel,0,'bbbbbbbb']])
    assert.deepEqual(f.writes, [])
  })
}

test('synthetic ESC disconnect clears consent and cannot resume HOLD on reconnect', async () => {
  const f = fixture()
  const { el, commands, report, advance } = f
  assert.equal(el.risk.disabled, false)
  el.risk.checked = true
  el.risk.onchange()
  await advance(10)
  assert.deepEqual(commands.at(-1), ['HOLD',3,1000,'aaaaaaaa'])
  for (let i=0; i<22; i++) {
    report({active:true, channel:3, applied:1000})
    await advance(100)
  }
  assert.equal(el.motor.disabled, false)
  el.motor.value = '40'
  el.motor.oninput()
  await advance(100)
  assert.deepEqual(commands.at(-1), ['HOLD',3,1400,'aaaaaaaa'])
  report({applied:1400})
  const cut = commands.length
  f.disconnect()
  await advance(400)
  report({ready:true, token:'bbbbbbbb', trim:'150015001500'})
  await advance(2500)
  assert.equal(el.risk.checked, false)
  assert.equal(+el.motor.value, 0)
  assert.equal(el.motor.disabled, true)
  assert.equal(f.ui.busy, false)
  assert.deepEqual(commands.slice(cut).filter(([kind]) => kind !== 'STOP'), [])
  assert.deepEqual(f.writes, [])
})
