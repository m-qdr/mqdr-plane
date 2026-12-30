'use strict'

globalThis.MQDRDeviceState = Object.freeze({
  // Use one clock per call. Preserve the display's upper-only age check on clock rollback.
  isFresh(now, at, windowMs) {
    return Number.isFinite(at) && now - at < windowMs
  },

  formatVoltage(mv, {estimated = false, digits = 2} = {}) {
    if (mv === null) return '—'
    return (estimated ? '≈ ' : '') + (mv / 1000).toFixed(digits).replace('.', ',') + ' В'
  },

  voltageStatus(record, mv) {
    const within = !!record && mv >= record.values[0] && mv <= record.values[2]
    return {within, calibrated: within && record.mask === 3}
  }
})
