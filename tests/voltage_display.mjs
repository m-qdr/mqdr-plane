import assert from 'node:assert/strict'
import '../configurator/device_state.js'

const {formatVoltage} = globalThis.MQDRDeviceState
assert.equal(formatVoltage(null), '—')
assert.equal(formatVoltage(null, {estimated: true}), '—')
assert.equal(formatVoltage(0), '0,00 В')
assert.equal(formatVoltage(12600), '12,60 В')
assert.equal(formatVoltage(9720, {estimated: true}), '≈ 9,72 В')
assert.equal(formatVoltage(9876.5), '9,88 В')

// USB divider estimates use tenths, including a trailing zero.
assert.equal(formatVoltage(10998, {estimated: true, digits: 1}), '≈ 11,0 В')
assert.equal(formatVoltage(9800, {estimated: true, digits: 1}), '≈ 9,8 В')
console.log('USB and Wi-Fi voltage display tests passed')
