import assert from 'node:assert/strict'
import '../configurator/device_state.js'
import './voltage_display.mjs'

const {isFresh, voltageStatus} = globalThis.MQDRDeviceState
// USB uses monotonic timestamps, Wi-Fi uses wall time and resets adcTime to zero.
for (const [at, windowMs] of [[0, 600], [4000, 2500], [1700000000000, 1400]]) {
  for (const age of [-1, 0, windowMs - 1, windowMs, windowMs + 1, 60000]) {
    const now = at + age
    assert.equal(isFresh(now, at, windowMs), now - at < windowMs)
  }
  for (const missing of [null, undefined, NaN]) {
    assert.equal(isFresh(1, missing, windowMs), false)
  }
}
assert.equal(isFresh(1700000000000, 0, 1400), false)
assert.deepEqual(voltageStatus(null, 1400), {within: false, calibrated: false})

for (const mask of [0, 1, 2, 3]) {
  const values = Object.freeze([1300, 9000, 1800, 12600])
  const record = Object.freeze({mask, values})
  for (let mv = 1000; mv <= 1900; mv++) {
    const usbWithin = mv >= values[0] && mv <= values[2]
    const wifiOutside = mv < values[0] || mv > values[2]
    const {within, calibrated} = voltageStatus(record, mv)
    assert.equal(within, usbWithin)
    assert.equal(calibrated, mask === 3 && usbWithin)
    assert.equal(!within, wifiOutside)
    assert.equal(!calibrated, mask !== 3 || wifiOutside)
  }
}
console.log('Device status freshness and voltage display regressions passed')
