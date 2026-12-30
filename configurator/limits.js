'use strict'
globalThis.MQDRLimits = (() => {
  const percentOK = n => Number.isInteger(n) && n >= 0 && n <= 100
  const pairOK = pair => Array.isArray(pair) && pair.length === 2 &&
    Number.isInteger(pair[0]) && pair[0] >= 1000 && pair[0] < 1500 &&
    Number.isInteger(pair[1]) && pair[1] > 1500 && pair[1] <= 2000
  function valid(p) {
    return (p?.mode === 'clip' || p?.mode === 'scale') && percentOK(p.percent) &&
      Array.isArray(p.servos) && p.servos.length === 3 && [0,1,2].every(i => pairOK(p.servos[i]))
  }
  const number = text => typeof text === 'string' && /^[0-9]{1,4}$/.test(text) ? Number(text) : NaN
  function parse(mode, percentText, edgeTexts) {
    if (!Array.isArray(edgeTexts) || edgeTexts.length !== 6) return null
    const p = {mode, percent:number(percentText),
      servos:[0,2,4].map(i => [number(edgeTexts[i]), number(edgeTexts[i+1])])}
    return valid(p) ? p : null
  }
  function encode(p) {
    if (!valid(p)) return null
    return (p.mode === 'scale' ? 'S' : 'C') + String(p.percent).padStart(3,'0') + p.servos.flat().join('')
  }
  function decode(record) {
    if (typeof record !== 'string' || !/^[CS][0-9]{27}$/.test(record)) return null
    return parse(record[0] === 'S' ? 'scale' : 'clip', record.slice(1,4), record.slice(4).match(/.{4}/g))
  }
  return Object.freeze({parse, valid, encode, decode, percentOK, pairOK, number})
})()
