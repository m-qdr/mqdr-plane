'use strict'
globalThis.MQDRProtocol = (() => {
  function crcHex(text) {
    let c = -1
    for (const ch of text) {
      c ^= ch.charCodeAt(0)
      for (let i=0;i<8;i++) c = (c>>>1) ^ ((c&1) ? 0xedb88320 : 0)
    }
    return (~c>>>0).toString(16).padStart(8,'0')
  }

  function checked(line) {
    if (typeof line !== 'string') return null
    const body = line.slice(0,-9)
    if (line !== body+' '+crcHex(body)) return null
    const fields = body.split(' ')
    const [type,role,id,data,value,last] = fields
    return {body,type,role,id,data,value,last,count:fields.length}
  }

  const token = /^[0-9a-f]{8}$/
  const trim = /^(BAD|[0-9]{12})$/
  const adc = /^(NA|[0-9]{4})$/

  function validPoints(text) {
    if (!/^\d{1,5}(,\d{1,5}){3}$/.test(text)) return false
    const [a,p,b,q] = text.split(',').map(Number)
    const ratioOK = (x,y) => 67*x <= 10*y && 10*y <= 73*x
    return a>=1100 && a<=1600 && b>=1601 && b<=1900 && p>=8500 && p<=11000 &&
      q>=11500 && q<=12600 && b-a>=200 && ratioOK(a,p) && ratioOK(b,q) && ratioOK(b-a,q-p)
  }

  function usb(line) {
    const frame = checked(line)
    if (!frame) return null
    const {body,type,role,id,data,value,last} = frame
    // MV and OK are replies, matched against pending operations by the caller.
    if (type==='V7/1' && (role==='MV'||role==='OK')) return {role,id,data}
    if (!token.test(id) || (role!=='S' && role!=='R')) return null
    const base = {role,id}
    switch (type) {
      case 'V7/1':
        if (/^V7\/1 [SR] [0-9a-f]{8} BAD(?: OFF)?$/.test(body)) return {...base,data}
        if (!/^V7\/1 [SR] [0-9a-f]{8} (NONE|[0-9,]+)(?: (ON|OFF|SENT|WAIT|FAULT))?$/.test(body) ||
            (data!=='NONE' && !validPoints(data)) ||
            (value && value!=='OFF' && (role==='S')!==(value==='ON'))) return null
        return {...base,data,tx:value}
      case 'V8': {
        if (frame.count!==5) return null
        const record = calParse(data,value)
        return record ? {...base,record} : null
      }
      case 'C1':
        if (!/^C1 S [0-9a-f]{8} [01] [0-3] (0|1[0-9]{3}|2000)$/.test(body)) return null
        return {...base,active:data==='1',channel:+value,applied:+last}
    }
    if (value!==undefined || !data) return null
    if (type==='FW1' && /^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,30}$/.test(data)) return {...base,firmware:data}
    if (type==='L1' && /^(NONE|BAD|[CS][0-9]{27})$/.test(data)) return {...base,data}
    if (type==='T1' && trim.test(data)) return {...base,data}
    if (type==='M1' && role==='S' && /^[12]$/.test(data)) return {...base,version:+data}
    if (type==='ADC/1' && role==='S' && adc.test(data)) return {...base,mv:Number(data)}
    return null
  }

  // Service uses the first matching line per type. B1 alone is unsealed.
  // Keep the snapshot's legacy field checks separate from stricter USB framing.
  function snapshot(text) {
    const lines = text.trim().split('\n')
    const get = type => lines.find(line=>line.startsWith(type+' S '))
    const read = type => checked(get(type))
    const v = read('V7/1'), l = read('L1'), b = get('B1')?.split(' ')
    if (!v || !l || !b || !token.test(v.id) || l.id!==v.id || b[2]!==v.id) return null
    if (!['NONE','BAD'].includes(l.data) && !MQDRLimits.decode(l.data)) return null
    const fw = usb(get('FW1'))
    const c = read('V8'), t = read('T1'), ad = read('ADC/1')
    return {
      firmware:fw?.id===v.id ? fw.firmware : undefined,
      token:v.id, board:v.data, tx:v.value, limits:l.data,
      arm:b[3]==='1', channel:+b[4], applied:+b[5],
      calRecord:c?.id===v.id ? calParse(c.data,c.value) : null,
      trimData:t?.id===v.id && trim.test(t.data) ? t.data : '',
      // NA clears the sample. Missing or corrupt samples age out in the UI.
      mv:ad?.data==='NA' ? null : ad?.id===v.id && adc.test(ad.data) ? +ad.data : undefined
    }
  }

  return Object.freeze({crcHex,usb,snapshot})
})()
