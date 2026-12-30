// Invoked only inside the disposable CDP target with Web Serial already replaced.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
export async function testUpdate({send,run,wait,press}) {
  const dir=process.env.MQDR_TEST_BUILD
  const binary=file=>readFileSync(dir+'/'+file).toString('base64')
  const md5=kind=>createHash('md5').update(readFileSync('configurator/firmware/1.0.0/'+kind+'.bin')).digest('hex')
  const snap=async file=>{
    if (process.env.MQDR_SHOTS) writeFileSync(process.env.MQDR_SHOTS+'/'+file+'.png',
      Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'))
  }
  await run("document.querySelector('[data-cal=\"input0\"]').value='9200'")
  const iconScale=id=>`(()=>{const b=el('${id}'),svg=b.querySelector('svg'),font=parseFloat(getComputedStyle(b).fontSize),r=b.getBoundingClientRect(),g=svg.getBoundingClientRect();return g.width===font && g.height===font && r.width>=44 && r.height>=44})()`
  for(const width of [375,1280]) {
    await send('Emulation.setDeviceMetricsOverride',{width,height:850,mobile:width===375,deviceScaleFactor:1})
    for(const name of ['monitor','diagnostic','limits','calibration','telemetry','bench','update']) {
      await run(width===375 ? "el('mobileNav').value='"+name+"'; el('mobileNav').dispatchEvent(new Event('change'))" :
        "el('"+name+"Tab').click()")
      assert.equal(await run("!el('"+name+"').hidden && !el('diagnostics').hidden && document.documentElement.scrollWidth<="+width),true,name)
      for(const id of ({monitor:['batteryHelp','usbToggle'],calibration:['calHelp']}[name]??[])) assert.equal(await run(iconScale(id)),true,`${width} ${id}`)
      assert.ok(await run("document.querySelector('.brand img').getBoundingClientRect().width<=20"))
      if(name==='calibration')await snap('calibration'+width)
      if(name==='limits') {
        assert.equal(await run("new Set([...document.querySelectorAll('.servo-grid .servo')].map(e=>Math.round(e.getBoundingClientRect().top))).size"),width===1280?1:3)
        await snap('limits'+width)
      }
    }
    assert.equal(await run("el('editLimits').disabled && el('percent').value==='' && document.querySelector('[data-cal=\"input0\"]').value==='9200'"),true)
    await snap('update'+width)
  }
  await run("el('updateTab').focus()")
  await press('ArrowUp',38)
  assert.equal(await run("document.activeElement.id"),'benchTab')
  await press('Enter',13)
  await wait("!el('bench').hidden")
  await run("el('monitorTab').click(); el('demo').click(); el('updateTab').click()")
  assert.equal(await run("!el('fwDisconnect').hidden && el('fwDisconnect').textContent==='Остановить демо' && el('fwStart').disabled"),true)
  await run("el('fwDisconnect').click()")
  await wait("el('fwDisconnect').hidden")
  assert.equal(await run("el('fwDisconnectHint').textContent.includes('Монитор отключён')"),true)
  await run(`(async()=>{

    const {Transport,ESPLoader}=await import('./vendor/esptool-0.8.0.js')
    window.f={opens:0,writes:0,resets:0,closed:0,trial:'',target:'main',blocks:[]}
    const bytes=b64=>Uint8Array.from(atob(b64),c=>c.charCodeAt(0))
    const boot=bytes('${binary('bootloader/bootloader.bin')}')
    const table=bytes('${binary('partition_table/partition-table.bin')}')
    const image=async name=>new Uint8Array(await (await fetch('./firmware/1.0.0/'+name+'.bin')).arrayBuffer())
    const apps={main:await image('main'),service:await image('service')}
    f.mainSize=apps.main.length; f.app=apps.service
    window.confirm=()=>{f.confirmed=(f.confirmed||0)+1;return f.trial!=='cancel' && f.trial!=='unknown'}
    navigator.serial.requestPort=async()=>{f.opens++; return {getInfo:()=>({usbVendorId:0x303a,usbProductId:0x1001})}}
    Transport.prototype.disconnect=async()=>{f.closed++}
    Object.assign(ESPLoader.prototype,{
      async detectChip(){this.chip={CHIP_NAME:f.trial==='chip'?'ESP32-S3':'ESP32-C6',readMac:async()=>'12:34:56:78:90:ab'}},
      async getSecurityInfo(){return {chipId:13,flashCryptCnt:0,parsedFlags:{SECURE_BOOT_EN:f.trial==='secure',SECURE_DOWNLOAD_ENABLE:false}}},
      async runStub(){this.IS_STUB=true},
      async detectFlashSize(){return f.trial==='size'?'2MB':'4MB'},
      async readFlash(offset,size) {
        if(offset===0) return boot
        if(offset===0x8000) return f.trial==='layout'?new Uint8Array(size):table
        if(offset!==65536) throw Error('unexpected read')
        f.appReads=(f.appReads||0)+1
        if(f.trial==='unknown' || (f.trial==='badReadback' && f.sent)) return new Uint8Array(size)
        return f.app.slice(0,size)
      },
      async eraseFlash(){f.erased=true;throw Error('erase')},
      async flashDeflBegin(size,compressed,address){
        f.writes++; f.blocks=[]
        if(address!==65536 || size!==apps[f.target].length) throw Error('bounds')
        return Math.ceil(compressed/this.FLASH_WRITE_SIZE)
      },
      async flashDeflBlock(block){if(f.trial==='loss') throw Error('disconnect'); f.blocks.push(block)},
      async flashDeflFinish(){
        const stream=new Blob(f.blocks).stream().pipeThrough(new DecompressionStream('deflate'))
        f.app=new Uint8Array(await new Response(stream).arrayBuffer()); f.sent=true
      },
      async flashMd5sum(){return f.target==='main'?'${md5('main')}':'${md5('service')}'},
      async after(){f.resets++}
    })
    window.pick=async (kind,version='1.0.0')=>{f.target=kind; el('fwKind').value=kind; await el('fwKind').onchange(); el('fwVersion').value=version; await el('fwVersion').onchange()}
  })()`)
  await run('catalogReady')
  assert.equal(await run("el('fwVersion').disabled && el('fwStart').disabled && (el('fwKind').compareDocumentPosition(el('fwVersion')) & Node.DOCUMENT_POSITION_FOLLOWING)!==0"),true)
  await run("el('fwKind').value='service';el('fwKind').onchange()")
  assert.deepEqual(await run("Array.from(el('fwVersion').options,o=>o.value).filter(x=>!x.startsWith('github:'))"),['','1.0.0'])
  assert.equal(await run("el('fwVersion').value==='' && el('fwStart').disabled && !f.opens"),true)
  for (const version of ['1.0.0']) {
    await run("el('fwVersion').value='"+version+"';el('fwVersion').onchange()")
    assert.equal(await run("el('fwImage').textContent.startsWith('Service') && el('fwImage').textContent.includes('"+version+"') && el('fwImage').textContent.includes('SHA-256 совпадает')"),true,version)
  }
  await run("el('fwSafe').checked=true;el('fwKind').value='main';el('fwKind').onchange()")
  assert.deepEqual(await run("Array.from(el('fwVersion').options,o=>o.value).filter(x=>!x.startsWith('github:'))"),['','1.0.0'])
  assert.equal(await run("el('fwVersion').value==='' && !el('fwSafe').checked && el('fwStart').disabled && el('fwHash').textContent==='—' && !f.opens && !f.writes"),true)
  for(const version of ['1.0.0']) {
    await run("el('fwVersion').value='"+version+"';el('fwVersion').onchange()")
    assert.equal(await run("el('fwImage').textContent.includes('Main "+version+"') && el('fwImage').textContent.includes('SHA-256 совпадает')"),true)
  }
  await run("el('fwKind').value='';el('fwKind').onchange()")
  assert.equal(await run("el('fwVersion').disabled && el('fwStart').disabled && !f.opens"),true)
  console.log('PASS purpose-first filtered versions, explicit selection, SHA and stale confirmation reset')
  await send('Network.enable')
  await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1})
  await run("window.originalFetch=fetch; window.fetch=async()=>new Response(new Uint8Array(f.mainSize)); pick('main')")
  assert.equal(await run("el('fwSafe').disabled && el('fwImage').textContent.includes('не прошёл')"),true)
  await run("window.fetch=originalFetch; pick('main')")
  assert.equal(await run("el('fwStart').disabled && !el('fwSafe').disabled && !f.opens && !f.writes"),true)
  const attempt=async trial=>{
    await run("f.sent=false; f.trial='"+trial+"'; el('fwSafe').click(); el('fwStart').onclick()")
    assert.equal(await run("f.closed===f.opens && !el('fwSafe').checked && !f.erased && !updating"),true)
  }
  await run("acquireUSB().then(release=>{window.releaseMonitor=release})")
  await attempt('blocked')
  assert.equal(await run("!f.opens && el('fwState').textContent.includes('другой вкладке')"),true)
  await run("releaseMonitor()")
  for(const trial of ['chip','secure','size','layout','cancel']){
    await attempt(trial)
    assert.equal(await run('f.writes'),0)
  }
  const confirmations=await run('f.confirmed||0'), reads=await run('f.appReads||0')
  await run('f.app=new Uint8Array(1048576)')
  await attempt('unknown')
  assert.equal(await run('f.confirmed'),confirmations+1)
  assert.equal(await run('f.appReads||0'),reads)
  assert.match(await run("el('fwState').textContent"),/Отменено/)
  assert.equal(await run('f.writes'),0)
  for(const trial of ['loss','badReadback']) {
    await attempt(trial)
    assert.match(await run("el('fwState').textContent"),/не подтверждена/)
    assert.equal(await run('f.resets'),0)
  }
  await run('f.app=new Uint8Array(1048576)')
  for(const kind of ['service','main']) {
    await run("pick('"+kind+"')")
    await attempt('ok')
    assert.match(await run("el('fwState').textContent"),/запись сверена/)
  }
  assert.equal(await run('f.resets===2 && f.writes===4'),true)
  console.log('PASS sidebar, mobile, state, SHA, preflight, cancel, interrupted write, readback and both esptool-js compressed streams')
}
