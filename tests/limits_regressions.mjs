// node --test tests/limits_regressions.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../configurator/limits.js', import.meta.url), 'utf8')
const limits = runInNewContext(source + '\nMQDRLimits', {}, {filename:'limits.js'})
const edges = ['1100','1900','1200','1800','1300','1700']

test('missing or malformed percent is never coerced to a valid setting', () => {
  for (const input of ['', ' ', 'abc', '5x', '1e2', '0.5', '-1', '101']) {
    assert.ok(!limits.parse('clip', input, [...edges]), JSON.stringify(input))
  }
  assert.ok(!limits.parse('', '60', [...edges]))
})

test('all six endpoints are required and every pair must straddle neutral', () => {
  for (let i=0; i<edges.length; i++) {
    for (const input of ['', ' ', 'abc', '1500', '1400.5', i%2 ? '2001' : '999', i%2 ? '1400' : '1600']) {
      const invalid = [...edges]
      invalid[i] = input
      assert.ok(!limits.parse('scale', '60', invalid), 'endpoint ' + i + ' = ' + JSON.stringify(input))
    }
  }
  assert.ok(!limits.parse('clip', '60', edges.slice(0,5)))
  assert.ok(!limits.parse('clip', '60', [...edges,'1400']))
})

test('explicit zero, maximum and asymmetric pairs survive the wire format', () => {
  for (const [mode,percent,values,wire] of [
    ['clip','0', [...edges], 'C000110019001200180013001700'],
    ['scale','60', [...edges], 'S060110019001200180013001700'],
    ['clip','100', ['1000','2000','1499','1501','1300','1750'], 'C100100020001499150113001750']
  ]) {
    const profile = limits.parse(mode,percent,values)
    assert.ok(profile)
    assert.equal(limits.encode(profile), wire)
    const decoded = limits.decode(wire)
    assert.equal(decoded.mode, mode)
    assert.equal(decoded.percent, Number(percent))
    assert.deepEqual(Array.from(decoded.servos, pair => Array.from(pair)),
      [[+values[0],+values[1]],[+values[2],+values[3]],[+values[4],+values[5]]])
  }
})

test('invalid wire profiles are rejected even when the length is correct', () => {
  for (const wire of ['C101110019001200180013001700', 'S060110019001500180013001700',
    'C060110019001200180013001500', 'X060110019001200180013001700']) {
    assert.ok(!limits.decode(wire), wire)
  }
})
