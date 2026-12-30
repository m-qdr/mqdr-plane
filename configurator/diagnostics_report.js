'use strict'

// Retain only projected status fields. Never store input frames or DOM messages.
window.createDiagnosticsReport = (read, button) => {
  const windowMs = 60000
  const samples = [], results = []
  function prune(list, now) {
    while (list.length && now - list[0].at > windowMs) list.shift()
  }
  function append(list, entry) {
    prune(list, entry.at)
    if (list.length >= 256) list.shift()
    list.push(entry)
  }
  function snapshot(at) {
    const {state, board, latest, firmwareMode, compact, seenAt, lost} = read()
    const synthetic = state === 'demo'
    const usb = state === 'reading' && !lost
    const role = usb && at-board?.at < 2500 ? board.role : null
    const diagAge = Date.now()-seenAt
    const diag = usb && diagAge >= 0 && diagAge < 3500 && !!firmwareMode
    const receiver = (synthetic || usb) && role !== 'S' && at-latest?.time < 3500
    return {
      at, state, synthetic, stale: !(role || diag || receiver),
      mode: synthetic ? 'demo' : role === 'S' ? 'Service' : role === 'R' ? 'Main' : 'unknown',
      firmwareMode: diag ? firmwareMode : null,
      compact: diag ? compact : null,
      telemetry: role ? board.tx ?? null : null,
      crsfValid: receiver ? latest.valid : null,
      linkQuality: receiver && latest.valid ? Number(latest.quality) : null
    }
  }
  function sample() {
    append(samples, snapshot(performance.now()))
  }
  function result(operation, confirmed) {
    append(results, {at: performance.now(), operation, confirmed})
  }
  function report() {
    const now = performance.now()
    prune(samples, now)
    prune(results, now)
    const operations = {}
    for (const {operation, confirmed} of results) {
      const counts = operations[operation] ??= {confirmed:0, unconfirmed:0}
      counts[confirmed ? 'confirmed' : 'unconfirmed']++
    }
    const {at, ...current} = snapshot(now)
    return {
      windowMs, hardwareVerified:false, current, operations,
      history: samples.map(({at, ...status}) => ({ageMs:Math.round(now-at), ...status}))
    }
  }
  button.onclick = () => {
    const blob = new Blob([JSON.stringify(report(), null, 2)], {type:'application/json'})
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = 'mqdr-usb-diagnostics.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  button.disabled = false
  setInterval(sample, 1000)
  return {sample, result}
}
