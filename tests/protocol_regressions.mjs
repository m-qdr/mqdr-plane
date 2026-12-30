// node --test tests/protocol_regressions.mjs (Node 22+). Expiry timers run in
// tests/configurator.mjs --status-only and tests/service_wifi.mjs with mock I/O.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {crc32} from 'node:zlib'

const context = {}
for (const name of ['calibration','limits','protocol']) {
  const source = readFileSync(new URL('../configurator/'+name+'.js',import.meta.url),'utf8')
  runInNewContext(source,context,{filename:name+'.js'})
}
const {crcHex,usb,snapshot} = context.MQDRProtocol
const seal = body => body+' '+crc32(body).toString(16).padStart(8,'0')
const id = '0123abcd'
const v = 'V7/1 S 0123abcd NONE OFF 0a9ea192'
const l = seal('L1 S '+id+' NONE')
const b = 'B1 S '+id+' 0 0 0'
const multi = (...lines) => snapshot(lines.join('\n')+'\n')
const points = '1300,9000,1800,12600'
const profile = 'C060110019001200180013001700'
const trim = '150015001500'

test('independent CRC vectors and legacy USB V7 statuses and replies',()=>{
  assert.equal(crcHex('123456789'),'cbf43926')
  assert.equal(usb(v).tx,'OFF')
  assert.equal(usb(seal('V7/1 S '+id+' NONE')).tx,undefined)
  assert.equal(usb(seal('V7/1 S '+id+' BAD OFF')).data,'BAD')
  for (const state of ['SENT','WAIT','FAULT','OFF'])
    assert.equal(usb(seal('V7/1 R '+id+' '+points+' '+state)).data,points)
  assert.equal(usb(seal('V7/1 OK '+id)).id,id)
  assert.equal(usb(seal('V7/1 MV 1300 9000')).data,'9000')
})

test('USB and Service decode the same CRC-protected records alongside distinct bench formats',()=>{
  const lines = ['L1 S '+id+' '+profile,'T1 S '+id+' '+trim,
    'V8 S '+id+' 3 '+points,'ADC/1 S '+id+' 1400'].map(seal)
  const status = multi(...lines,v,'B1 S '+id+' 1 3 1600')
  assert.equal(status.limits,usb(lines[0]).data)
  assert.equal(status.trimData,usb(lines[1]).data)
  assert.deepEqual(status.calRecord,usb(lines[2]).record)
  assert.equal(status.calRecord.mask,3)
  assert.equal(status.mv,usb(lines[3]).mv)
  const center = usb(seal('C1 S '+id+' 1 3 1600'))
  assert.deepEqual([center.active,center.channel,center.applied],[true,3,1600])
  assert.deepEqual([status.arm,status.channel,status.applied],[true,3,1600])
  for (const n of [1,2]) assert.equal(usb(seal('M1 S '+id+' '+n)).version,n)
  for (const line of [...lines,v,l]) assert.equal(usb(line.slice(0,-1)+'x'),null)
})

test('valid CRC does not rescue malformed USB statuses',()=>{
  for (const body of ['V7/1 S deadBEEF NONE OFF','V7/1 R '+id+' NONE ON',
    'V7/1 S '+id+' NONE WAIT','V7/1 S '+id+' 1300,9000,1400,12600 ON',
    'V8 S '+id+' 4 '+points,'V8 S '+id+' 0 '+points+' extra',
    'L1 S '+id+' C001','T1 R '+id+' 1500','ADC/1 S '+id+' 999',
    'C1 S '+id+' 1 4 1200','C1 S '+id+' 1 3 2001','M1 S '+id+' 3'])
    assert.equal(usb(seal(body)),null,body)
})

test('missing, corrupt or inconsistent required lines cannot renew a snapshot',()=>{
  assert.equal(multi(v,l,b).token,id)
  for (const lines of [[v,l],[v,b],[l,b],[v.replace('NONE','BAD'),l,b],
    [v,l.replace('NONE','BAD'),b],[v,l,b.replace(id,'00000000')],
    [v,seal('L1 S deadbeef NONE'),b],[v,seal('L1 S '+id+' C999'+profile.slice(4)),b]])
    assert.equal(multi(...lines),null)
})

test('optional records cannot leak across tokens or refresh a stale ADC sample',()=>{
  const ad = seal('ADC/1 S '+id+' 1500')
  const s = multi(v,l,b,ad.replace('1500','1600'),seal('T1 S deadbeef '+trim),
    seal('V8 S deadbeef 3 '+points))
  assert.equal(s.trimData,'')
  assert.equal(s.calRecord,null)
  assert.equal(s.mv,undefined)
  assert.equal(multi(v,l,b,seal('ADC/1 S deadbeef 1500')).mv,undefined)
  assert.equal(multi(v,l,b,seal('ADC/1 S '+id+' NA')).mv,null)
  assert.ok(Number.isNaN(usb(seal('ADC/1 S '+id+' NA')).mv))
})

test('FW1 requires a sealed version and the same Service session in snapshots',()=>{
  const body='FW1 S '+id+' 1.0.0-service-bench'
  const fw=seal(body)
  assert.equal(usb(fw).firmware,'1.0.0-service-bench')
  assert.equal(multi(v,l,b,fw).firmware,'1.0.0-service-bench')
  assert.equal(multi(v,l,b).firmware,undefined)
  for(const line of [fw.replace('bench','Bench'),seal(body+' extra'),seal('FW1 S '+id+' <x>'),seal('FW1 S '+id+' '+'a'.repeat(32))]) {
    assert.equal(usb(line),null)
    assert.equal(multi(v,l,b,line).firmware,undefined)
  }
  for(const line of [seal(body.replace(id,'deadbeef')),seal(body.replace(' S ',' R '))])
    assert.equal(multi(v,l,b,line).firmware,undefined)
})
