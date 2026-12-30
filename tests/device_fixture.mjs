// Software-only client fixture. Calls are sequential and time advances only
// through advance(). The host process owns the simulated device and fake NVS.
import {spawn, execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runInNewContext} from 'node:vm'
import {fileURLToPath} from 'node:url'
import {crc32} from 'node:zlib'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = readFileSync(join(root, 'configurator/limits.js'), 'utf8')
export const limits = runInNewContext(source + '\nMQDRLimits', {}, {filename:'limits.js'})

export function buildHost(after) {
  const dir = mkdtempSync(join(tmpdir(), 'mqdr-device-'))
  after(() => rmSync(dir, {recursive:true, force:true}))
  const binary = join(dir, 'host')
  execFileSync(process.env.CC || 'cc', [
    '-std=c11', '-Wall', '-Wextra', '-Werror', '-Ibridge/main',
    'tests/device_host.c', 'bridge/main/battery.c', '-o', binary
  ], {cwd:root, env:{...process.env, TMPDIR:dir, CLANG_MODULE_CACHE_PATH:dir}})
  return binary
}

function seal(body) {
  return body + ' ' + crc32(body).toString(16).padStart(8, '0')
}

export function device(t, binary) {
  const host = spawn(binary, [], {stdio:['pipe','pipe','inherit']})
  const closed = once(host, 'close')
  const replies = createInterface({input:host.stdout})[Symbol.asyncIterator]()
  t.after(async () => {
    host.stdin.end()
    const [code] = await closed
    if (code !== 0) throw Error('Host fixture exited with ' + code)
  })
  async function ask(line) {
    if (!/^[ -~]{1,90}$/.test(line)) throw Error('Invalid fixture input')
    host.stdin.write(line + '\n')
    const {value, done} = await replies.next()
    if (done) throw Error('Missing host reply')
    return value
  }

  async function control(line) {
    if (await ask(line) !== 'OK') throw Error('Rejected fixture operation: ' + line)
  }

  let now = 0
  function transport(name, ttl) {
    let last = null, connected = true
    function status() {
      return last && {...last, fresh:connected && now - last.at < ttl}
    }
    function link(up) {
      connected = up
      if (!up) last = null
    }
    async function exchange(payload) {
      if (!connected) throw Error('OFFLINE')
      const reply = await ask(name + ' ' + payload)
      if (reply === 'OFFLINE') {
        last = null
        throw Error(reply)
      }
      return reply
    }
    async function read() {
      const raw = await exchange('read')
      last = null
      const body = raw.slice(0,-9)
      const match = /^L1 ([RS]) ([0-9a-f]{8}) (\S+)$/.exec(body)
      if (!match || seal(body) !== raw) throw Error('Invalid status')
      const [,role,id,data] = match
      if (data !== 'NONE' && !limits.decode(data)) throw Error('Bad profile')
      last = {role,id,data,at:now}
      return status()
    }
    function prepare(profile) {
      if (!status()?.fresh) throw Error('STALE')
      const data = limits.encode(profile)
      if (!data) throw Error('Invalid profile')
      return seal('L1 SET ' + last.id + ' ' + data)
    }
    // Outcome is a harness observation, never an HTTP acknowledgement.
    async function submit(frame) {
      if (!status()?.fresh) throw Error('STALE')
      last = null
      const result = await exchange(frame)
      if (result !== 'SAVED') throw Error(result)
    }
    return {
      read, status, prepare, submit, link,
      invalidate() { last = null },
      async save(profile) { return submit(prepare(profile)) }
    }
  }

  const usb = transport('usb', 2500)
  const wifi = transport('wifi', 1500)
  return {
    usb, wifi,
    async advance(ms) {
      if (!Number.isSafeInteger(ms) || ms < 0 || !Number.isSafeInteger(now + ms))
        throw RangeError('Invalid time step')
      await control('time ' + (now + ms))
      now += ms
    },
    async restart(mode) {
      if (!['Main','Service'].includes(mode)) throw Error('Invalid mode')
      usb.invalidate()
      wifi.invalidate()
      await control(mode)
    },
    async plug(up) {
      usb.link(up)
      if (up) wifi.invalidate()
      await control(up ? 'plug' : 'unplug')
    },
    failNextCommit:() => control('fail')
  }
}
