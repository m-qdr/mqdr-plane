import assert from 'node:assert/strict'

// Reuse the offline PWA and Web Serial fixture from configurator.mjs.
export async function testReload({send,run,wait,reloadUSB}) {
  await reloadUSB()
  await run("el('mobileNav').value='monitor'; el('mobileNav').dispatchEvent(new Event('change')); el('usb').click()")
  await wait("picks===1 && !el('stop').disabled")
  await reloadUSB()
  await wait("!el('monitor').hidden && el('frames').textContent==='99'")
  assert.ok(await run("opens===1 && !picks && !writes && !el('autoUSB').checked && el('monitorTab').ariaPressed==='true'"))
  await run("el('benchTab').click(); document.querySelector('#bench [data-id=risk]').checked=true")
  await reloadUSB()
  await wait("!el('bench').hidden && !el('stop').disabled")
  assert.ok(await run("!document.querySelector('#bench [data-id=risk]').checked && !writes && !picks"))
  await run("el('autoUSB').click(); el('stop').click()")
  await wait("!el('usb').disabled")
  await reloadUSB()
  await run("plug()")
  await new Promise(resolve=>setTimeout(resolve,700))
  assert.ok(await run("el('autoUSB').checked && !opens && !picks && !writes"))
  await run("unplug(); ports=[{...portMock}]; plug(ports[0])")
  await wait("opens===1 && !el('stop').disabled")
  await run("el('updateTab').click(); el('fwSafe').checked=true")
  await reloadUSB()
  assert.ok(await run("!el('update').hidden && !el('fwSafe').checked && el('fwStart').disabled && !opens && !picks && !writes"))
  await run("el('monitorTab').click(); el('autoUSB').click()")
  for (const setup of [
    'ports.push({...portMock})',
    'ports=[{...portMock,getInfo:()=>({usbVendorId:1,usbProductId:2})}]',
    'ports.push({getInfo:()=>({})})',
    'window.denied=true',
    'navigator.locks.request("mqdr-plane-usb",()=>new Promise(()=>{}))',
    'history.replaceState({mqdrV1:{page:"monitor",active:"1:2",paused:""}},""); ports=[{...portMock,getInfo:()=>({usbVendorId:1,usbProductId:2})}]'
  ]) {
    await run("el('usb').click()")
    await wait("!el('stop').disabled")
    const {identifier}=await send('Page.addScriptToEvaluateOnNewDocument',{source:setup})
    await reloadUSB()
    await send('Page.removeScriptToEvaluateOnNewDocument',{identifier})
    assert.ok(await run("!opens && !picks && !writes && !el('monitor').hidden"),setup)
    await reloadUSB()
  }
  await run("ports.push({...portMock}); el('usb').click()")
  await wait("!el('stop').disabled && el('knownPorts').options.length===3")
  await reloadUSB()
  assert.ok(await run("!opens && !picks && !writes"),'one of two identical ports remains')
  await run("history.replaceState({mqdrV1:{page:'invalid',active:123}},'');localStorage.removeItem(autoKey)")
  await reloadUSB()
  assert.ok(await run("!el('onboarding').hidden && !opens && !picks && !writes"))
  console.log('OK: offline reload, navigation, passive USB, stop, hotplug, risk reset, firmware, ambiguous and missing ports')
}
