// Service diagnostics only. Generate checksums independently of the browser parser.
import {crc32} from 'node:zlib'

function line(body) {
  return body+' '+crc32(body).toString(16).padStart(8,'0')+'\n'
}

// Omitting ADC models a missing sample, distinct from an explicit NA response.
export function serviceRead({token,points,tx,mask,anchors,adc,limits='NONE',trim='150015001500'}) {
  return line('V7/1 S '+token+' '+points+' '+tx)
    + line('L1 S '+token+' '+limits)
    + line('T1 S '+token+' '+trim)
    + line('V8 S '+token+' '+mask+' '+anchors.join(','))
    + (adc===undefined ? '' : line('ADC/1 S '+token+' '+adc))
}

const anchors = [1400,9800,1800,12600]
const first = {token:'ab120001',points:anchors.join(','),tx:'OFF',mask:3,anchors}
const restarted = {...first,token:'ab120002'}
export const readings = {
  fresh:{...first,adc:1500},
  silent:first,
  restarted,
  recovered:{...restarted,adc:1600}
}
