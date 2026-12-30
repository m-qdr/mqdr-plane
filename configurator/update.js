'use strict'
// Catalog metadata is separate from the existing hardware and image checks.
let releases=[]
let catalogLoading=true
const catalogReady=FirmwareCatalog.load(location.hostname,(...args)=>fetch(...args)).then(result=>{
  releases=result.images
  catalogLoading=false
  show('fwCatalogStatus',(result.githubOK?(result.githubComplete?'GitHub Releases':'GitHub Releases · неполный список'):'GitHub Releases недоступен')+
    (result.local?(result.localOK?' · локальные стендовые сборки':' · локальный каталог недоступен'):''))
  return selectKind()
})
const applicationOffset=0x10000
let selectedImage, selection=0
async function sha256(bytes) {
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}
async function catalogImage(entry) {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000)
  try {
    const response=await fetch(entry.url,{redirect:'error',credentials:'omit',cache:entry.source==='local'?'no-store':'default',signal:controller.signal})
    if (!response.ok) throw Error()
    return new Uint8Array(await response.arrayBuffer())
  } finally {clearTimeout(timer)}
}
function refreshUpdate() {
  const reason=!supported ? 'Нужен Web Serial в настольном Chrome или Edge.' :
    busy || demoTimer || writing ? 'Сначала отключите USB-монитор на этом шаге.' :
    !selectedImage ? 'Сначала выберите проверенный образ.' : ''
  $('fwSafe').disabled=updating || !!reason
  $('fwStart').disabled=updating || !!reason || !$('fwSafe').checked
  $('fwKind').disabled=updating
  const session=!!(busy||demoTimer||writing)
  $('fwDisconnect').hidden=!session||updating
  $('fwDisconnect').disabled=updating||!!writing||(!reader&&!demoTimer)
  $('fwDisconnect').textContent=demoTimer?'Остановить демо':'Отключить монитор USB'
  show('fwDisconnectHint',updating?'USB занят мастером обновления.':
    writing?'Дождитесь завершения текущей операции.':
    session?(reader||demoTimer?'Завершите текущий сеанс кнопкой ниже. USB-кабель оставьте подключённым.':'Дождитесь освобождения USB-порта.'):
    'Монитор отключён. USB-кабель можно оставить подключённым.')
  $('fwVersion').disabled=updating||catalogLoading||!$('fwKind').value
  $('mobileNav').disabled=updating
  for (const page of pages) $(page+'Tab').disabled=updating
  const wizard=!$('update').hidden
  const active=$('diagnostics').dataset.state==='reading'||$('diagnostics').dataset.state==='demo'
  $('usbControls').hidden=wizard&&!active
  $('knownPorts').hidden=wizard
  $('usbExtra').hidden=wizard
  $('usbMore').hidden=wizard
  $('support').hidden=wizard || busy || !!demoTimer
  updateNotice()
  if ($('usbMore').hidden) closeUsbMenu()
  $('demo').hidden=!$('update').hidden
  show('fwHint',updating ? 'Порт занят мастером обновления.' : reason || 'Проверьте условия стенда. Автоподключение на этой вкладке приостановлено.')
}
async function selectImage() {
  const serial=++selection
  selectedImage=null
  $('fwSafe').checked=false
  $('fwProgress').hidden=true
  show('fwState','')
  show('fwHash','—')
  refreshUpdate()
  const version=$('fwVersion').value
  const kind=$('fwKind').value
  if (!kind) return show('fwImage','Выберите назначение прошивки.')
  const entry=releases.find(r=>r.id===version&&r.kind===kind)
  if (!entry) return show('fwImage','Выберите доступную версию. USB не открывается.')
  const {size,hash}=entry, name=kind==='main'?'Main':'Service Wi-Fi/USB'
  show('fwImage','Проверяем файл…')
  try {
    const bytes=await catalogImage(entry)
    if (bytes.length!==size || size>0x100000 || bytes[0]!==0xe9 || bytes[12]!==13 ||
        bytes[13]!==0 || await sha256(bytes)!==hash) throw Error()
    if (serial!==selection) return
    selectedImage={name:name+' '+entry.version,bytes,hash}
    show('fwHash',hash)
    show('fwImage',selectedImage.name+' · ESP32-C6 · SHA-256 совпадает')
  } catch {
    if (serial===selection) show('fwImage','Файл недоступен или не прошёл проверку. Запись запрещена.')
  }
  refreshUpdate()
}
class UpdateRefused extends Error {}
async function inspectDevice(loader) {
  await loader.detectChip()
  if (loader.chip?.CHIP_NAME!=='ESP32-C6') throw new UpdateRefused('Требуется ESP32-C6.')
  const security=await loader.getSecurityInfo()
  if (security.chipId!==13 || security.flashCryptCnt!==0 ||
      security.parsedFlags?.SECURE_BOOT_EN!==false || security.parsedFlags.SECURE_DOWNLOAD_ENABLE!==false)
    throw new UpdateRefused('Не удалось подтвердить совместимый режим защиты.')
  const mac=await loader.chip.readMac(loader)
  if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac)) throw new UpdateRefused('Плата не идентифицирована.')
  await loader.runStub()
  if (!loader.IS_STUB || await loader.detectFlashSize()!=='4MB') throw new UpdateRefused('Не подтверждена память 4 МБ.')
  const matches=async (address,size,hash)=>await sha256(await loader.readFlash(address,size))===hash
  if (!await matches(0,22192,'4c64c8a5471766f500da670b12ff1c3288130edbd0b67b5bf7cd84a06a68b1ec') ||
      !await matches(0x8000,3072,'7f00b6c042a89b15b0cac534f82ed988caf29278ff5700b0c511eb1b5bb7c820'))
    throw new UpdateRefused('Загрузчик или таблица разделов не совпадают с MQDR Plane.')
  return {name:'Текущая сборка (версия не проверяется)',mac}
}
async function startUpdate() {
  refreshUpdate()
  if ($('update').hidden || $('fwStart').disabled) return
  const image=selectedImage
  updating=true
  show('status','Мастер обновления · выбор порта')
  checking++
  refreshUpdate()
  $('fwProgress').hidden=true
  let release,transport,started=false,verified=false,port
  const guard=e=>{ e.preventDefault(); e.returnValue='' }
  window.addEventListener('beforeunload',guard)
  try {
    release=await acquireUSB()
    if(!release)throw new UpdateRefused('USB занят в другой вкладке конфигуратора. Отключите там монитор.')
    show('fwState','Выберите встроенный порт USB Serial/JTAG платы ESP32-C6.')
    port=await navigator.serial.requestPort({filters:[{usbVendorId:0x303a,usbProductId:0x1001}]})
    show('status','Мастер обновления · проверка USB')
    const info=port.getInfo()
    if (info.usbVendorId!==0x303a || info.usbProductId!==0x1001 || port.readable || port.writable)
      throw new UpdateRefused('Порт несовместим или уже занят.')
    show('fwState','Проверяем плату и разметку памяти. Запись ещё не началась.')
    const {Transport,ESPLoader}=await import('./vendor/esptool-0.8.0.js')
    transport=new Transport(port,false)
    const loader=new ESPLoader({transport,baudrate:115200,terminal:{clean(){},write(){},writeLine(){}}})
    const current=await inspectDevice(loader)
    show('modeLabel','Установлено до записи · '+current.name)
    if (await sha256(image.bytes)!==image.hash) throw new UpdateRefused('Изменился файл прошивки.')
    if (!window.confirm('ESP32-C6 · 4 МБ · '+current.mac+'\n'+current.name+' → '+image.name+
      '\n\nТолько USB, без аккумулятора, внешнего питания, мотора и приводов. Пропеллер снят.\nЗаписать приложение сейчас и перезапустить плату?'))
      throw new UpdateRefused('Отменено.')
    if (document.hidden || !window.isSecureContext || !$('fwSafe').checked || selectedImage!==image ||
        port.connected===false || await loader.chip.readMac(loader)!==current.mac)
      throw new UpdateRefused('Не удалось повторно подтвердить выбранную плату.')
    started=true
    show('status','Мастер обновления · запись приложения')
    show('fwState','Запись '+image.name+' · не отключайте USB.')
    $('fwProgress').value=0
    $('fwProgress').hidden=false
    await loader.writeFlash({fileArray:[{address:applicationOffset,data:image.bytes}],
      eraseAll:false,compress:true,flashMode:'keep',flashSize:'keep',flashFreq:'keep',
      reportProgress:(_,sent,total)=>{ if(total) $('fwProgress').value=100*sent/total }})
    show('fwState','Сверяем SHA-256 записанного приложения…')
    if (await sha256(await loader.readFlash(applicationOffset,image.bytes.length))!==image.hash) throw Error()
    verified=true
    await loader.after('hard_reset')
    show('fwState',image.name+' · запись сверена. Отправлен перезапуск. Проверьте режим в мониторе.')
  } catch (e) {
    show('fwState',verified ? 'Запись сверена, перезапуск не подтверждён.' :
      started ? 'Запись не подтверждена. Оставьте приводы отключёнными. Может потребоваться восстановление через загрузчик.' :
      (e instanceof UpdateRefused ? e.message : !port && e.name==='NotFoundError' ? 'Порт не выбран.' :
      'Не удалось проверить плату или открыть порт.')+' Запись не началась.'+
      (transport ? ' Плата может остаться в загрузчике.' : ''))
  } finally {
    try { await transport?.disconnect() } catch { $('fwState').append(' Не удалось закрыть USB.') }
    await release?.()
    window.removeEventListener('beforeunload',guard)
    $('fwSafe').checked=false
    $('fwProgress').hidden=true
    updating=false
    show('status','Монитор USB отключён')
    show('modeLabel','Режим платы пока неизвестен')
    refreshUpdate()
  }
}
function availableVersions(kind) {
  return releases.filter(r=>r.kind===kind)
}
async function selectKind() {
  const kind=$('fwKind').value, versions=$('fwVersion')
  versions.replaceChildren(new Option(kind?(catalogLoading?'Загружаем каталог…':'Выберите версию'):'Сначала выберите назначение',''))
  for (const entry of availableVersions(kind)) versions.add(new Option(entry.version+
    (entry.source==='local'?' · локальная стендовая'+(entry.build?' '+entry.build:''):entry.prerelease?' · GitHub (предварительная)':' · GitHub'),entry.id))
  return selectImage()
}
$('fwVersion').onchange=selectImage
$('fwKind').onchange=selectKind
$('fwDisconnect').onclick=()=>{if(!$('fwDisconnect').disabled&&!updating) return $('stop').onclick()}
$('fwSafe').onchange=refreshUpdate
$('fwStart').onclick=startUpdate
selectKind()
