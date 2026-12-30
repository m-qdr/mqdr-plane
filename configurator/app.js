'use strict'
const serviceDiag = 'Service · данные приёмника и настройка MQDR/1 здесь недоступны.'
const $ = id => document.getElementById(id)
const show = (id, value) => {
  $(id).textContent = value
  if (id==='boardState') $('txBoard').textContent=value
  if (id==='boardPoints') $('txPoints').textContent=value
}
const voltageHelp = $('voltageHelp')
for (const id of ['batteryHelp','calHelp']) {
  $(id).onclick = () => {
    $('helpDetails').open = false
    voltageHelp.showModal()
    voltageHelp.scrollTop = 0
  }
}
$('closeHelp').onclick = () => voltageHelp.close()

const supported = window.isSecureContext && !!navigator.serial?.requestPort
show('support', supported
  ? 'Открытие порта может перезапустить плату.'
  : 'USB недоступен. Откройте localhost в настольном Chrome или Edge. Демо доступно без USB.')

let updating=false
$('monitor').hidden=true
const pages=Array.from(document.querySelectorAll('nav button'),button=>button.getAttribute('aria-controls'))
// The current history entry belongs to this tab and survives a reload.
// Never store board data, form fields or permission to perform an operation.
const reloading = performance.getEntriesByType('navigation')[0]?.type === 'reload'
let currentPage = pages[0], sessionPort = '', pausedId = ''
function saveSession() {
  try {
    history.replaceState({...history.state, mqdrV1:{page:currentPage, active:sessionPort, paused:pausedId}}, '')
  } catch { /* Navigation and manual USB remain available. */ }
}
function navigate(name) {
  if (updating) return
  if (name==='update') checking++
  if (!$('bench').hidden && name!=='bench') resetConsent()
  for (const page of pages) {
    $(page).hidden=page!==name
    $(page+'Tab').setAttribute('aria-pressed',String(page===name))
  }
  currentPage=name
  saveSession()
  $('mobileNav').value=name
  show('pageTitle',$(name+'Tab').textContent)
  $('fwSafe').checked=false
  refreshUpdate()
  render()
}
for (const name of pages) {
  const button=$(name+'Tab')
  $('mobileNav').add(new Option(button.textContent,name))
  button.onclick=()=>navigate(name)
  button.onkeydown=e=>{
    const i=pages.indexOf(name)
    const next={ArrowDown:(i+1)%pages.length,ArrowUp:(i+pages.length-1)%pages.length,Home:0,End:pages.length-1}[e.key]
    if (next===undefined) return
    e.preventDefault()
    $(pages[next]+'Tab').focus()
  }
}
$('mobileNav').onchange=()=>navigate($('mobileNav').value)

let serialOutput, diagExpiry, firmwareMode, compact, seenAt
function clearDiag() {
  clearTimeout(diagExpiry)
  firmwareMode = null
  $('compact').disabled = true
  show('diagStatus',board?.role==='S' ? serviceDiag : 'Нет свежих данных диагностики USB (MQDR/1)')
  clearADC()
}
function observeDiag(raw) {
  if (!reader || !raw.startsWith('MQDR/')) return
  clearTimeout(diagExpiry)
  const status = raw.match(/^MQDR\/1 C6 (base|cal12020|telemetry) compact=([01])$/)
  if (!status) return clearDiag()
  const changed = firmwareMode !== status[1]
  firmwareMode = status[1]
  if (changed) clearADC()
  compact = status[2] === '1'
  seenAt = Date.now()
  if (!board && !interrupted) show('boardState','Нет V7/1 · запись недоступна')
  show('diagStatus','MQDR/1 · ' + firmwareMode + ' · USB ' + (compact ? 'без PWM и ticks' : 'с PWM и ticks'))
  show('compact', compact ? 'Добавить поля PWM и ticks в USB' : 'Убрать поля PWM и ticks из USB')
  $('compact').disabled = !serialOutput || serialOutput.locked
  diagExpiry = setTimeout(clearDiag,3500)
}
$('compact').onclick = async () => {
  if (!firmwareMode || Date.now()-seenAt >= 3500 || !serialOutput || serialOutput.locked) return
  const writer = serialOutput.getWriter()
  const session = reader
  $('compact').disabled = true
  show('diagStatus','Ожидание статуса платы…')
  try {
    await writer.write(new TextEncoder().encode('MQDR/1 COMPACT '+(compact ? '0' : '1')+'\n'))
  } catch {
    if (session === reader) show('diagStatus','Ошибка записи USB')
  } finally { writer.releaseLock() }
}

// Nominal divider only. Never write to the measured calibration profile.
const divider = Object.freeze({upper:120, lower:20, gain:1, offsetMv:0})
const {encode:encodeLimits,decode:decodeLimits,number:limitNumber,percentOK,pairOK}=MQDRLimits
let draftBase=null, limitsDirty=false, limitsConflict=false
let limitFrame, limitExpiry, pendingLimitsRead=false
let board, writing, boardTimer, writeTimer, interrupted=false
let centerFrame=null,centerTimer=0,trimFrame=null,motorFrame=null,benchUI=null;
let calFrame=null,liveADC=null,calUI=null,calSampleTimer;
let adcExpiry, voltageExpiry, voltageUntil=0, voltageReceived=0, pendingSample=false
function hideVoltage(reason) {
  clearTimeout(voltageExpiry)
  voltageUntil=0
  show('estimate','Нет данных')
  show('packEstimate','Нет данных')
  show('packReason',reason)
}
function displayVoltage(value,reason,calibrated) {
  clearTimeout(voltageExpiry)
  voltageReceived=Date.now()
  voltageUntil=performance.now()+1000
  show('estimate',value)
  show('packEstimate',value)
  show('packReason',reason)
  show('packLabel',calibrated ? 'Калибровано по точкам' : 'Расчётное, не откалибровано')
  show('calLabel',calFrame ? (calFrame.mask===3?'Откалибровано':calFrame.mask?'Частично откалибровано':'Не откалибровано') : calibrated ? 'Калибровано по точкам' : 'Расчётное, не откалибровано')
  voltageExpiry=setTimeout(()=>hideVoltage('Нет нового показания за 1 с'),1000)
}
function unavailable(reason) {
  if (performance.now()<voltageUntil) show('packReason','Последнее значение · '+reason)
  else hideVoltage(reason)
}
document.addEventListener('visibilitychange',()=>{
  if (voltageUntil && (performance.now()>=voltageUntil || Date.now()-voltageReceived>=1000)) hideVoltage('Нет нового показания за 1 с')
})
function clearADC() {
  pendingSample=false
  liveADC=null;clearTimeout(calSampleTimer);calUI?.update()
  clearTimeout(adcExpiry)
  hideVoltage(firmwareMode === 'base' ? 'Базовая прошивка не передаёт ADC. Нужна сборка Main или Service с ADC.'
    : 'Нет свежих данных ADC · для измерений используйте Main или Service с ADC')
  show('adc','Нет данных')
}
function observeADC(raw) {
  if (!reader || !raw.startsWith('ADC/1 ')) return
  const service=board?.role==='S'
  let mv
  if (service) {
    const frame=MQDRProtocol.usb(raw)
    if (!frame || frame.id!==board.id || performance.now()-board.at>2500 || writing) return
    mv=frame.mv
  } else {
    if (!raw.startsWith('ADC/1 ADC1_CH1 ')) return
    mv=Number(raw.match(/^ADC\/1 ADC1_CH1 mV=(\d{4}) \(USB\)$/)?.[1])
  }
  pendingSample=false
  clearTimeout(adcExpiry)
  show('adc','Нет данных')
  liveADC=null;clearTimeout(calSampleTimer);calUI?.update()
  if (!(mv>=1000 && mv<=1900)) return unavailable('Некорректное показание ADC')
  show('adc',mv+' мВ')
  liveADC={mv,at:performance.now()};calSampleTimer=setTimeout(()=>calUI?.update(),1001);calUI?.update()
  adcExpiry=setTimeout(clearADC,3500)
  if (!service) {
    const age=Date.now()-seenAt
    if (firmwareMode!=='cal12020' || age<0 || age>=3500) return
  }
  if (calFrame?.id===board?.id && calFrame) {
    const pack=calEstimate(calFrame,mv)
    const {within,calibrated}=MQDRDeviceState.voltageStatus(calFrame,mv)
    if(pack!==null) displayVoltage(MQDRDeviceState.formatVoltage(pack,{estimated:!calibrated}),
      'ADC '+mv+' мВ · '+(within?'точки платы':'вне опорных точек'),calibrated)
    return
  }
  if (board?.points) {
    if (service) {
      const [a,p,b,q]=board.points.split(',').map(Number)
      if (mv<a || mv>b) return unavailable('Вне диапазона калибровки')
      const pack=Math.round(p+(mv-a)*(q-p)/(b-a))
      displayVoltage(MQDRDeviceState.formatVoltage(pack),'Service · ADC '+mv+' мВ · расчёт по точкам платы',true)
      return
    }
    pendingSample=true
    return unavailable('Ожидание результата платы')
  }
  const {upper, lower, gain, offsetMv} = divider
  const pack = mv * (upper+lower)/lower * gain + offsetMv
  if (pack < 7500 || pack > 12900) return unavailable('Расчёт вне диапазона 7,5–12,9 В')
  const value = MQDRDeviceState.formatVoltage(pack,{estimated:true,digits:1})
  displayVoltage(value,'ADC ' + mv + ' мВ · 120/20 кОм · ×7 · не использовать для защиты батареи',false)
}

let latest, paint, demoTimer, reader, expiry
function monitorText(id, value) {
  if ($(id).textContent !== value) show(id,value)
}

function monitorPWM(tail) {
  // USB order is S1, S2, S3, ESC. Keep commands in channel order.
  const fields = tail.match(/^ PWM=(\d+),(\d+),(\d+),(\d+)(?: ticks=\d+,\d+,\d+,\d+)?$/)
  if (!fields) return null
  const [,s1,s2,s3,esc] = fields
  const values = [s1,s2,esc,s3].map(Number)
  return values.every(v => v >= 1000 && v <= 2000) ? values : null
}

function gauge(id, value, unit) {
  const bar = $(id+'Bar')
  if (bar.hidden !== (value == null)) bar.hidden = value == null
  if (bar.value !== Number(value ?? bar.min)) bar.value = value ?? bar.min
  monitorText(id, value == null ? '—' : value + unit)
}

function render() {
  cancelAnimationFrame(paint)
  paint = null
  clearTimeout(expiry)
  const now = performance.now()
  const remaining = latest ? 3500 - (now - latest.time) : 0
  const roleTime = board ? 2500 - (now - board.at) : 0
  const role = roleTime > 0 ? board.role : null
  const demo = $('diagnostics').dataset.state === 'demo'
  const snapshot = remaining > 0 && remaining <= 3500 ? latest : null
  // Role status and channel data expire independently.
  const next = Math.min(snapshot ? remaining : Infinity, role ? roleTime : Infinity)
  if (Number.isFinite(next)) expiry = setTimeout(render,Math.ceil(next))
  const data = snapshot?.valid ? snapshot : null
  const source = demo ? 'Демо · имитация' : role === 'S' ? 'Service' : role === 'R' ? 'Main'
    : reader ? 'USB · режим неизвестен' : ''
  monitorText('monitorSource',source)
  const state = role === 'S' ? 'Данные приёмника недоступны' : demo && data ? 'Пример CRSF'
    : data ? 'CRSF · приём' : snapshot ? 'Нет данных · valid=0' : latest ? 'Данные устарели' : 'Нет данных'
  monitorText('valid',state)
  const hint = data && !data.pwm ? (data.hasTail ? 'Некорректные данные PWM в снимке.'
    : 'В снимке нет PWM. Поля PWM и ticks можно включить в разделе «Диагностика USB».') : ''
  monitorText('monitorHint',hint)
  if ($('monitorHint').hidden !== !hint) $('monitorHint').hidden = !hint
  monitorText('frames',snapshot?.frames ?? '—')
  gauge('quality',data?.quality,' %')
  if ($('states').dataset.arm !== (data?.arm ?? '')) $('states').dataset.arm = data?.arm ?? ''
  monitorText('arm',data ? (data.arm === '1' ? '1 Вкл.' : '0 Выкл.') : '—')
  for (let i=0;i<5;i++) gauge('ch'+(i+1),data?.channels[i],' мкс')
  for (let i=0;i<4;i++) gauge('pwm'+(i+1),data?.pwm?.[i],' мкс')
}

let firmwareExpiry
function firmwareLabel(value='неизвестна') {
  clearTimeout(firmwareExpiry)
  show('connectedFirmware','Прошивка: '+value)
}

function receive(raw) {
  if (!raw) return
  if (reader && raw.startsWith('WIFI/1 ')) {
    const k=raw.match(/^WIFI\/1 KEY (MQDR-Plane-[0-9A-F]{6}) ([0-9a-f]{24})$/)
    show('wifiDetails',k?'Сеть: '+k[1]+' · пароль: '+k[2]:'Не удалось получить Wi-Fi-ключ.')
    return
  }
  if (reader && raw.startsWith('FW1 ')) {
    const frame = MQDRProtocol.usb(raw)
    if (frame && board && frame.id===board.id && frame.role===board.role && performance.now()-board.at<2500) {
      firmwareLabel(frame.firmware)
      firmwareExpiry=setTimeout(()=>firmwareLabel(),2500)
    }
    return
  }
  observeBoard(raw)
  if (reader && raw.startsWith('V7/1 ')) {
    if (board?.role === 'S') latest = null
    paint ??= requestAnimationFrame(render)
  }
  if(reader&&raw.startsWith('V8 '))observeCalibration(raw)
  if (reader && raw.startsWith("L1 ")) observeLimits(raw)
  if (reader && raw.startsWith('C1 ')) observeCenter(raw)
  if (reader && raw.startsWith('T1 ')) observeTrim(raw)
  if (reader && raw.startsWith('M1 ')) observeMotor(raw)
  observeDiag(raw)
  observeADC(raw)
  if (board?.role === 'S') return
  const match = raw.match(/\bCRSF valid=([01]) frames=(\d+) LQ=(\d+) ARM=([01]) CH=(\d+,\d+,\d+,\d+,\d+)(?=\s|$)/)
  if (match) {
    const [,valid,frames,quality,arm,list] = match
    const channels = list.split(',').map(Number)
    if (valid === '0' || (+quality <= 100 && channels.every(v => v >= 1000 && v <= 2000))) {
      const tail = raw.slice(match.index + match[0].length).trimEnd()
      latest = {time:performance.now(), valid:valid === '1', frames, quality, arm, channels,
        pwm:monitorPWM(tail), hasTail:!!tail}
    } else latest = null
    if (!latest?.valid) render()
    else paint ??= requestAnimationFrame(render)
  }
}
document.addEventListener('visibilitychange', render)

const auto = $('autoUSB')
const canAuto = supported && typeof navigator.serial.getPorts === 'function'
const usbLockName='mqdr-plane-usb'
const hasUsbLocks=typeof navigator.locks?.request==='function'
// No queued opens: a delayed grant could outlive the user's device selection.
// Resolve with a release function that also waits for the lock manager.
function acquireUSB() {
  if(!hasUsbLocks)return Promise.resolve(async()=>{})
  return new Promise((resolve,reject)=>{
    const finished=navigator.locks.request(usbLockName,{ifAvailable:true},lock=>{
      if(!lock){resolve(null);return}
      return new Promise(done=>resolve(()=>{done();return finished}))
    })
    finished.catch(reject)
  })
}
const autoKey = 'mqdr-usb-v1:' + location.pathname
let remembered = '', activePort, checking = 0, busy = false, reconnect = false
// Object identity only tracks lifecycle events for a particular wrapper.
const detached = new WeakSet()
let disconnected = false, manualStop = false, pausedPort = null
let storageWarning = ''
const more=$('usbMore')
function closeUsbMenu(restore=false) {
  if (!more.open) return
  more.open=false
  if (restore) $('usbToggle').focus()
}
document.addEventListener('click',event=>{
  if (!more.contains(event.target)) closeUsbMenu()
})
document.addEventListener('focusin',event=>{
  if (!more.contains(event.target)) closeUsbMenu()
})
more.addEventListener('keydown',event=>{
  if (event.key==='Escape') {
    event.preventDefault()
    closeUsbMenu(true)
  }
})
$('usbPanel').addEventListener('click',event=>{
  if (event.target.closest('button')) closeUsbMenu(true)
})
let autoNotice='',portNotice=''
function updateNotice() {
  const text=[portNotice,autoNotice].filter(Boolean).join(' ')
  show('usbNotice',text)
  $('usbNotice').hidden=!text || !$('update').hidden
}
function hint(message,normal=false) {
  autoNotice=(normal ? '' : message)+storageWarning
  updateNotice()
  show('autoHint', message + storageWarning)
}
function usbId(info) {
  const ids = [info.usbVendorId, info.usbProductId]
  return ids.every(n => Number.isInteger(n) && n > 0 && n <= 65535) ? ids.join(':') : ''
}
function persistUSB() {
  try {
    localStorage.setItem(autoKey,JSON.stringify({enabled:auto.checked, id:remembered}))
    storageWarning = ''
  } catch { storageWarning = ' Настройку не удалось сохранить.' }
}
function autoStatus() {
  if (!canAuto) return hint('Автоподключение недоступно в этом браузере.',true)
  if (!hasUsbLocks) return hint('Без Web Locks подключение только вручную. Закройте другие вкладки конфигуратора.')
  if (!auto.checked) return hint('Отключено. Первый выбор порта всегда вручную.',true)
  if (!remembered) return hint('Нажмите «Подключить» или «Подключить новое устройство».',true)
  if(pausedId) return hint('Сеанс закрыт. Автоподключение возобновится после переподключения кабеля.',true)
  hint('Только один разрешённый порт с теми же VID и PID. Ручное отключение не меняет настройку.',true)
}
const picker = $('knownPorts')
const numbers = new WeakMap()
let nextNumber = 1, portList = [], listRevision = 0, listTimer, lastUsedPort=null, pickedByUser=false
function chosen() {
  return portList[picker.selectedIndex-1]
}
function updatePicker() {
  picker.disabled = $('usb').disabled || !portList.length
  $('openKnown').disabled = picker.disabled || !chosen()
  $('reloadPorts').disabled = !canAuto
  const port=activePort || chosen()
  const details=port ? portDetails(port) : ''
  picker.title=$('device').title=details
  show('portDetails',details)
  if (activePort && reader) show('device',describe(activePort))
  const known=portList.length>0,state=$('diagnostics').dataset.state,active=state==='reading'||state==='demo'
  $('openKnown').hidden=!known||active
  $('usb').hidden=active
  $('stop').hidden=!active
  show('stop',state==='demo'?'Остановить демо':'Отключить')
  const slot=known ? $('newPort') : $('usbControls')
  if ($('usb').parentElement!==slot) slot.append($('usb'))
  show('usb',known ? 'Подключить новое устройство' : 'Подключить USB')
}
// Labels describe this list only. Selection still uses the SerialPort object.
const vendors=new Map([[0x303a,'Espressif'],[0x10c4,'Silicon Labs'],[0x0403,'FTDI'],[0x1a86,'WCH']])
function portInfo(port) {
  try { return port.getInfo() } catch { return {} }
}
function portType(port) {
  const info=portInfo(port)
  const vendor=vendors.get(info.usbVendorId)
  if (vendor) return vendor+' USB'
  if (info.usbVendorId!=null || info.usbProductId!=null) return 'USB-порт'
  return info.bluetoothServiceClassId ? 'Bluetooth' : 'Серийный порт'
}
function portDetails(port) {
  const info=portInfo(port)
  return info.usbVendorId!=null || info.usbProductId!=null
    ? 'VID '+hex(info.usbVendorId)+' · PID '+hex(info.usbProductId) : ''
}
function describe(port) {
  if (!numbers.has(port)) numbers.set(port,nextNumber++)
  const name=portType(port)
  const same=portList.filter(item=>portType(item)===name)
  let n=same.indexOf(port)+1
  if (!n || same.length<2) return name
  let suffix=''
  while (n) {
    n--
    suffix=String.fromCharCode(65+n%26)+suffix
    n=Math.floor(n/26)
  }
  return name+' · '+suffix
}
function present(port) {
  return !detached.has(port) && port.connected !== false
}
async function refreshPorts() {
  const revision = ++listRevision
  let listed = false, available = [], message = 'Список недоступен в этом браузере.'
  if (canAuto) {
    try {
      available = [...new Set(await navigator.serial.getPorts())].filter(present)
      listed = true
      message = available.length ? 'Буквы различают порты только в текущем списке. VID/PID не уникальны. Если сомневаетесь, отключите лишние устройства.'
        : 'Нет доступных портов. Подключите устройство и разрешите доступ.'
    } catch { message = 'Нет доступа к списку. Проверьте разрешения браузера.' }
  }
  if (revision !== listRevision) return
  const previous = chosen()
  const match=remembered?available.filter(port=>usbId(portInfo(port))===remembered):[]
  // A duplicate seen during this session could be the only device left
  // after reload. Require a fresh manual selection in that case.
  if (sessionPort && listed && uniquePort(available,sessionPort).port!==activePort) {
    sessionPort=''
    saveSession()
  }
  // A new document has new SerialPort wrappers. Bind a restored pause
  // only to a unique match, or lift it if the cable is already absent.
  if (pausedId && !pausedPort && pausedId===remembered && listed && available.every(port=>usbId(portInfo(port)))) {
    if (match.length===1) pausedPort=match[0]
    if (!match.length) clearPause()
  }
  // Retain a known object, otherwise restore a remembered identity only when unique.
  const selected=available.includes(activePort)?activePort:
    pickedByUser&&available.includes(previous)?previous:
    available.includes(lastUsedPort)?lastUsedPort:match.length===1&&available.every(port=>usbId(portInfo(port)))?match[0]:null
  if(pickedByUser&&!available.includes(previous))pickedByUser=false
  portList = available
  picker.replaceChildren(new Option(available.length ? 'Выберите порт' : 'Нет доступных портов',''))
  for (const port of available) {
    const option = new Option(describe(port),String(numbers.get(port)))
    option.title=portDetails(port)
    picker.add(option)
    option.selected = port === selected
  }
  if (previous && !activePort && !available.includes(previous) && !selected) message = 'Порт исчез. Выберите устройство заново.'
  portNotice=message.startsWith('Порт исчез') || message.startsWith('Нет доступа') ? message : ''
  updateNotice()
  show('portHint',message)
  updatePicker()
}
function portsChanged() {
  refreshPorts()
  clearTimeout(listTimer)
  listTimer = setTimeout(refreshPorts,600)
}
picker.onchange = () => { checking++; pickedByUser=!!chosen(); updatePicker() }
$('reloadPorts').onclick = refreshPorts
$('openKnown').onclick = () => {
  const port = chosen()
  if (port && !picker.disabled) connectUSB(port,true)
}
function uniquePort(ports,target) {
  let match
  for (const port of new Set(ports)) {
    if (!present(port)) continue
    const id=usbId(portInfo(port))
    if (!id) return {error:'Не удалось однозначно узнать порт. Выберите вручную.'}
    if (id!==target) continue
    if (match) return {error:'Несколько портов с теми же VID и PID. Выберите вручную.'}
    match=port
  }
  return {port:match}
}
function clearPause() {
  pausedPort=null
  pausedId=''
  saveSession()
  autoStatus()
}
async function tryAuto(onArrival = false, restoreId = '') {
  const target = restoreId || (auto.checked && remembered)
  if (!hasUsbLocks || !$('update').hidden || !canAuto || !target || busy || demoTimer || pickedByUser || pausedId) return
  const token = ++checking
  try {
    // A connect event may precede the updated permission list. Retry discovery
    // only, never open() itself. A new event or user action cancels this scan.
    for (const delay of onArrival ? [80,170,350] : [0]) {
      if (delay) await new Promise(resolve => setTimeout(resolve,delay))
      if (token !== checking) return
      const ports = await navigator.serial.getPorts()
      if (token !== checking) return
      const {port,error} = uniquePort(ports,target)
      if (error) return hint(error)
      if (port) {
        connectUSB(port,false,target)
        return
      }
    }
    hint('Разрешённый порт с сохранёнными VID и PID не найден. Подключитесь вручную.')
  } catch {
    if (token === checking) hint('Нет доступа к списку портов. Подключитесь вручную.')
  }
}

const diagnosticsReport = window.createDiagnosticsReport?.(() => ({
  state: $('diagnostics').dataset.state, board, latest, firmwareMode, compact, seenAt, lost: disconnected
}), $('saveReport'))

function mode(message, state = 'idle', info = '') {
  if (latest || board || firmwareMode) diagnosticsReport?.sample()
  clearDiag()
  const demo = state === 'demo'
  if (writing) interrupted=true
  if (state==='reading') interrupted=false
  forgetBoard(interrupted ? 'Произошёл обрыв связи. Результат записи неизвестен. Сверьте данные после подключения.' : message)
  auto.disabled = !canAuto || !hasUsbLocks || demo || state === 'busy'
  $('points').disabled = demo
  $('demoWarning').hidden = !demo
  show('status', message)
  $('status').classList.toggle('demo',demo)
  firmwareLabel(state==='reading' ? 'неизвестна' : 'нет подключения')
  $('diagnostics').dataset.state=state
  $('support').hidden=state!=='idle' || !$('update').hidden
  show('device', info)
  $('usb').disabled = !supported || state !== 'idle'
  updatePicker()
  $('demo').disabled = state !== 'idle'
  $('stop').disabled = state !== 'reading' && !demo
  if (!$('update').hidden) {
    refreshUpdate()
  }
  latest = null
  diagnosticsReport?.sample()
  render()
}
mode('Нет подключения')

$('demo').onclick = () => {
  checking++
  mode('Демо · синтетические данные', 'demo')
  let n = 0
  function sample() {
    n++
    const ch3 = Math.round(1500 + 350 * Math.sin(n))
    receive('CRSF valid=1 frames=' + (n * 496) + ' LQ=' + (100-n%12) +
      ' ARM=0 CH=1500,1500,' + ch3 + ',1497,1012 PWM=1500,1500,1497,1000 ticks=1229,1229,1226,819')
  }
  sample()
  diagnosticsReport?.sample()
  render()
  demoTimer = setInterval(sample, 1000)
  if (!$('update').hidden) refreshUpdate()
}
$('stop').onclick = async () => {
  if (demoTimer) {
    clearInterval(demoTimer)
    demoTimer = null
    mode('Демо остановлено')
  } else if (reader) {
    sessionPort=''
    if (auto.checked) {
      pausedPort=activePort
      pausedId=usbId(portInfo(activePort))
    }
    saveSession()
    checking++;reconnect = false;autoStatus()
    manualStop = true
    mode('Отключение…', 'busy')
    try { await reader.cancel() } catch { /* read() reports disconnection */ }
  }
}

function hex(value) {
  return value == null ? '—' : value.toString(16).padStart(4,'0').toUpperCase()
}
$('usb').onclick = () => connectUSB()
async function connectUSB(candidate,manual=false,target='') {
  if (!$('update').hidden || busy || demoTimer) return

  const attempt=++checking
  busy = true
  manualStop = false
  reconnect = false
  mode(manual ? 'Проверка порта…' : candidate ? 'Автоподключение…' : 'Выбор порта…', 'busy')
  let port, release, opened = false, result = 'USB отключён'
  try {
    release=await acquireUSB()
    if (!release) {
      result='USB занят в другой вкладке конфигуратора.'
      hint(result)
      return
    }
    if(attempt!==checking || !$('update').hidden || candidate && !present(candidate))return
    if (target) {
      // Permission or ambiguity may have changed while acquiring the lock.
      const ports = await navigator.serial.getPorts()
      if (attempt!==checking || uniquePort(ports,target).port!==candidate) {
        result='Список портов изменился. Выберите устройство вручную.'
        return
      }
    }
    if (manual) {
      const allowed = await navigator.serial.getPorts()
      if (!allowed.includes(candidate) || !present(candidate)) {
        result = 'Порт недоступен. Выберите устройство заново.'
        return
      }
    }
    port = candidate || await navigator.serial.requestPort()
    disconnected = false
    activePort = port
    await port.open({baudRate:115200})
    opened = true
    if (disconnected) return
    const info = port.getInfo()
    serialOutput = port.writable
    reader = port.readable.getReader()
    detached.delete(port)
    lastUsedPort=port; pickedByUser=false
    if (!candidate || manual) {
      remembered = usbId(info)
      persistUSB()
    }
    sessionPort=usbId(info)
    clearPause()
    mode(candidate && !manual ? 'USB подключён автоматически' : 'USB подключён', 'reading', describe(port))
    let received = false
    show('boardState','USB открыт · ожидание статуса V7/1')
    boardTimer = setTimeout(() => {
      if (board || !reader || firmwareMode) return
      show('boardState',received ? 'USB получает данные, но нет полной строки статуса V7/1. Проверьте порт и версию прошивки.'
        : 'USB открыт, но за 2,5 с не получено ни одного байта. Проверьте выбранный порт.')
    },2500)
    refreshPorts()
    const decoder = new TextDecoder()
    let pending = ''
    while (true) {
      const {done,value} = await reader.read()
      if (done) {
        result = manualStop ? 'USB отключён вручную' : disconnected
          ? 'Устройство USB отключено'
          : 'Поток USB завершён. Подключите порт повторно.'
        break
      }
      if (value.byteLength) received = true
      const rows = (pending + decoder.decode(value,{stream:true})).split(/\r?\n/)
      pending = rows.pop().slice(-2048)
      for (const row of rows) receive(row.slice(0,2048))
    }
  } catch (error) {
    result = error.name === 'NotFoundError' && !port ? 'Выбор отменён'
      : 'Ошибка USB · проверьте кабель и доступность порта (' + error.name + ')'
  } finally {
    sessionPort=''
    saveSession()
    mode('Закрытие USB…','busy')
    reader?.releaseLock()
    serialOutput = null
    clearDiag()
    reader = null
    if (opened) {
      try { await port.close() } catch { result += ' · Не удалось закрыть порт USB' }
    }
    activePort = null
    await release?.()
    busy = false
    mode(result)
    refreshPorts()
    if (port && !opened) hint('Порт занят или недоступен. Подключитесь вручную.')
    if (reconnect && (opened || disconnected)) tryAuto(true)
  }
}

auto.onchange = () => {
  checking++
  reconnect = false
  persistUSB()
  clearPause()
  tryAuto()
}
if (canAuto) {
  try {
    const saved = JSON.parse(localStorage.getItem(autoKey))
    auto.checked = saved?.enabled === true
    if (typeof saved?.id === 'string') remembered = saved.id
  } catch { /* no usable preference */ }
  navigator.serial.addEventListener('connect', event => {
    const port = event.port || event.target
    detached.delete(port)
    portsChanged()
    if (!auto.checked || demoTimer || pausedId) return
    if (busy) {
      if (disconnected || (activePort && !reader)) reconnect = true
    } else tryAuto(true)
  })
  navigator.serial.addEventListener('disconnect', event => {
    const port = event.port || event.target
    detached.add(port)
    if(pausedPort===port || pausedPort?.connected===false) clearPause()
    portsChanged()
    if (port !== activePort) return
    disconnected = true
    sessionPort=''
    saveSession()
    if (reader) reader.cancel().catch(()=>{})
  })
}
// update.js is deferred after app.js. Restore navigation before discovery
// so the firmware wizard still suppresses automatic opens.
document.addEventListener('DOMContentLoaded',()=>{
  let saved
  try { if (reloading) saved=history.state?.mqdrV1 } catch { /* ignore unreadable state */ }
  if (remembered && saved?.paused===remembered && auto.checked)
    pausedId=saved.paused
  if (pages.includes(saved?.page)) navigate(saved.page)
  else saveSession()
  autoStatus()
  refreshPorts()
  if (!reloading) tryAuto()
  else if (pages.includes(saved?.page) && saved.paused==='' && remembered && saved.active===remembered)
    tryAuto(false,saved.active)
})

const defaults = {version:3, limits:{
  mode:'clip', percent:100, servos:[[1000,2000],[1000,2000],[1000,2000]]
}}
const endpoints = [1,2,3].map(i => [$('min'+i),$('max'+i)])
function formLimits() {
  return MQDRLimits.parse($('throttleMode').value,$('percent').value,endpoints.flat().map(input=>input.value))
}
function loadLimitForm(limits) {
  draftBase=encodeLimits(limits)
  limitsDirty=limitsConflict=false
  $('throttleMode').value = limits?.mode??''
  $('percent').value = limits?.percent??''
  for(let i=1;i<=3;i++) {
    $('min'+i).value=limits?.servos[i-1][0]??''
    $('max'+i).value=limits?.servos[i-1][1]??''
  }
  for(const field of $('editLimits').querySelectorAll('input'))field.removeAttribute('aria-invalid')
  $('limitStatus').classList.remove('error')
  show('limitStatus','')
}
function updateProfile() {
  if (!writing) show('limitsResult','')
  resetConsent()
  const p=formLimits()
  const badPercent=!percentOK(limitNumber($('percent').value))
  $('percent').setAttribute('aria-invalid',badPercent)
  for (const pair of endpoints) {
    const bad=!pairOK(pair.map(input=>limitNumber(input.value)))
    for(const input of pair)input.setAttribute('aria-invalid',bad)
  }
  limitsDirty=!p||encodeLimits(p)!==draftBase
  $('limitStatus').classList.toggle('error',!p || limitsConflict)
  show('limitStatus',limitsConflict?'Профиль на плате изменился. Считайте настройки заново.':
    p?(limitsDirty?'Изменения ещё не сохранены на плату.':'Значения совпадают с платой.'):
    badPercent?'Введите целый процент от 0 до 100.':'Проверьте крайние положения: минимум 1000–1499, максимум 1501–2000 мкс.')
  limitsButtons()
}
$('editLimits').oninput=updateProfile

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => show('offline','Доступно офлайн'))
    .catch(() => show('offline','Офлайн недоступен'))
} else show('offline','Офлайн недоступен')

// V7/1: passive readback, only a confirmed click can transmit SET.
const {crcHex}=MQDRProtocol
$('wifiKey').onclick=async () => {
  if (!reader || !serialOutput || serialOutput.locked || board?.role!=='S' || writing || benchUI?.busy || centerFrame?.applied) return
  const writer=serialOutput.getWriter()
  show('wifiDetails','Запрашиваю ключ…')
  try { await writer.write(new TextEncoder().encode('WIFI/1 KEY\n')) }
  catch { show('wifiDetails','USB-запрос не выполнен.') }
  finally { writer.releaseLock() }
  setTimeout(()=>{if($('wifiDetails').textContent==='Запрашиваю ключ…')show('wifiDetails','Нет ответа. Нужен Service с Wi-Fi.')},2500)
}
function describeBoard() {
  const service = board?.role === 'S'
  $('wifiKey').disabled=!service || !reader || !serialOutput || serialOutput.locked || !!writing
  const label = !board ? 'Режим платы пока неизвестен' : service
    ? 'Service · сервисный режим настройки' : 'Main · основная прошивка, только просмотр калибровки и телеметрии'
  if ($('modeLabel').textContent !== label) show('modeLabel',label)
  if (!firmwareMode && (service || $('diagStatus').textContent === serviceDiag))
    show('diagStatus',service ? serviceDiag : 'Нет свежих данных диагностики USB (MQDR/1)')
  const reason = !board ? 'Нужен свежий статус платы в режиме Service.'
    : !service ? 'В Main запись недоступна. Для изменений нужен Service.'
    : writing ? 'Идёт запись. Не отключайте USB.'
    : !reader || !serialOutput || serialOutput.locked ? 'Порт недоступен для записи.' : ''
  show('applyHint',reason || (!calFrame?'Для независимой калибровки нужен Service.':''))
  show('txHint',!$('txToggle').disabled ? '' : reason || (!board.tx ? 'Нужен статус телеметрии Service.' :
    $('txReady').disabled ? 'Ожидаем свежий статус платы.' : 'Подтвердите условия переключения.'))
}
function boardButton() {
  const available = board?.role==='S' && board.tx && reader && serialOutput &&
    !serialOutput.locked && !writing && !benchUI?.busy && !centerFrame?.active && !centerFrame?.applied && performance.now()-board.at<=2500
  $('txReady').disabled = !available
  $('txToggle').disabled = !available || !$('txReady').checked
  describeBoard()
  limitsButtons()
  centerButtons()
  calUI?.update()
}
function forgetBoard(message) {
  clearTimeout(boardTimer)
  clearTimeout(writeTimer)
  const lostLimits = !!writing?.limits
  centerFrame=null;trimFrame=null;motorFrame=null;clearTimeout(centerTimer);benchUI?.clear();
  if (writing) diagnosticsReport?.result('settingsWrite', false)
  board = writing = null
  calFrame=null;liveADC=null;calUI?.clear()
  show('wifiDetails','Нужен подключённый Service с Wi-Fi.')
  clearLimits()
  if (lostLimits) show('limitsResult','Запись не подтверждена. Проверьте профиль после восстановления связи.')
  $('editLimits').disabled = true
  $('txReady').checked = false
  $('txReady').disabled = $('txToggle').disabled = true
  show('txState','Нет свежего статуса')
  $('points').disabled = !!demoTimer
  show('boardPoints','—')
  show('boardState',message)
  describeBoard()
}
function confirmSetting() {
  diagnosticsReport?.result('settingsWrite', true)
  clearTimeout(writeTimer)
  writing = null
}
function boardError(expired=false) {
  firmwareLabel()
  forgetBoard(writing ? 'Ошибка · запись не подтверждена. Сверьте данные платы.'
    : expired ? 'Статус V7/1 устарел. Ожидание новой строки USB.'
    : 'Ошибка формата или CRC статуса V7/1. Ожидание новой строки USB.')
  clearADC()
}
function observeBoard(raw) {
  if (!reader || !raw.startsWith('V7/1 ')) return
  const frame = MQDRProtocol.usb(raw)
  if (!frame) return boardError()
  const {role:kind,id,data,tx} = frame
  if (data==='BAD' && (kind==='S'||kind==='R')) {
    boardError()
    show('boardState','Ошибка хранилища · запись заблокирована')
    show('txState','Ошибка NVS · передача заблокирована')
    return
  }
  if (kind==='MV') {
    if (!pendingSample || board?.role!=='R' || !board.points || firmwareMode!=='cal12020' ||
        $('adc').textContent!==id+' мВ' || !/^\d+$/.test(data)) return
    pendingSample=false
    const [a,p,b,q] = board.points.split(',').map(Number)
    const expected = Math.round(p+(Number(id)-a)*(q-p)/(b-a))
    if (+id<a || +id>b || expected!==+data) return unavailable('Вне точек или ошибка сверки')
    const label = MQDRDeviceState.formatVoltage(+data)
    displayVoltage(label,'Данные платы · ADC '+id+' мВ',true)
    return
  }
  if (kind==='OK') {
    if (writing?.id!==id) return boardError()
    writing.ok = true
    show('boardState','Записано · проверяем данные на плате…')
    return
  }
  const points = data==='NONE' ? '' : data
  const changed = board?.id!==id || board?.role!==kind || board?.points!==points
  if (changed) {
    firmwareLabel()
    clearLimits(kind==='S' && board?.role==='S')
    calFrame=null
    if (kind==='S' || (board && (board.role!==kind || board.points!==points))) clearADC()
  }
  if (changed || board.tx!==tx) $('txReady').checked=false
  board = {role:kind,id,points,tx,at:performance.now()}
  const states = {OFF:'Сохранено · выключено',ON:'Сохранено · включено. В Service передачи нет',
    WAIT:'Включено · нет свежей отправки',FAULT:'Включено · ошибка UART, передача остановлена',
    SENT:'Включено · свежий кадр передан в UART. Приём по радио не подтверждён'}
  const baseState=!tx ? 'Нужен статус телеметрии Service' : states[tx]
  board.txLabel=baseState
  show('txState',baseState+(tx?(calFrame?.mask===3||points?' · калиброванное по точкам':' · расчётное напряжение'):''))
  show('txToggle',tx==='ON' ? 'Выключить телеметрию' : 'Включить телеметрию')
  clearTimeout(boardTimer)
  boardTimer = setTimeout(() => boardError(true),2500)
  show('boardPoints',calFrame?calFrame.values.join(',')+' · '+(calFrame.mask===3?'2/2':calFrame.mask?'1/2':'0/2'):points||'Нет точек')
  if (writing && id!==writing.id) {
    if (!writing.ok || kind!=='S' || (!writing.cal && points!==writing.points) || (writing.expected && tx!==writing.expected)) return boardError()
    if (writing.limits || writing.trim || writing.cal) {
      writing.verify = id
      boardButton()
      return
    }
    confirmSetting()
    $('points').disabled = false
    show('boardState','Подтверждено · прочитано с платы')
  } else if (changed && !writing) {
    show('boardState',kind==='S' ? 'Service (сервисный режим настройки) · данные формы не записаны' : 'Main (основная прошивка) · только чтение')
  }
  boardButton()
}
$('txReady').onchange = boardButton
$('txToggle').onclick = async () => {
  boardButton()
  if ($('txToggle').disabled) return
  const on = board.tx==='OFF'
  await sendSetting(board.points,on?'ON':'OFF','TX',on?'1':'0')
}
async function sendSetting(points,expected,action,value,cal=null) {
  const id = board.id
  $('points').disabled = true
  const request = writing = {id,points,expected,limits:action==='LIMITS' ? value : null,trim:action==='TRIM' ? value : null,cal}
  resetConsent()
  if (request.limits) {
    $('editLimits').disabled=true
    show('limitsResult','Запись и сверка профиля. Не отключайте USB.')
  }
  boardButton()
  show('boardState',request.limits ? 'Запись профиля · не отключайте USB' : 'Запись · не отключайте USB')
  writeTimer = setTimeout(boardError,4500)
  const body = request.limits ? 'L1 SET '+id+' '+value : request.trim?'T1 SET '+id+' '+value:request.cal?'V8 SET '+id+' '+value:'V7/1 '+action+' '+id+' '+value
  let writer
  try {
    writer = serialOutput.getWriter()
    await writer.write(new TextEncoder().encode(body+' '+crcHex(body)+'\n'))
  } catch {
    if (writing===request) boardError()
  } finally { writer?.releaseLock() }
}

function observeCalibration(raw){
  const frame=MQDRProtocol.usb(raw)
  if(!frame||frame.role!==board?.role||frame.id!==board.id)return
  const {record:r,id}=frame
  calFrame={...r,id,at:performance.now()}
  if(board.tx)show('txState',board.txLabel+(r.mask===3?' · калиброванное по точкам':' · расчётное напряжение'))
  show('boardPoints',r.values.join(',')+' · '+(r.mask===3?'2/2':r.mask?'1/2':'0/2'));
  if(writing?.verify===id&&writing.cal){
    if(r.mask!==writing.cal.mask||r.values.join(',')!==writing.cal.values.join(','))return boardError();
    confirmSetting();$('points').disabled=false;show('boardState','Точка сохранена · прочитано с платы');
  }
  calUI?.update();boardButton();
}
calUI=createCalibrationController($('points'),{
  state:()=>({record:calFrame?.id===board?.id?calFrame:null,sample:liveADC&&performance.now()-liveADC.at<=1000?liveADC.mv:null,
    ready:!!(calFrame&&calFrame.id===board?.id&&performance.now()-calFrame.at<2500&&board.role==='S'&&reader&&serialOutput&&!serialOutput.locked&&!demoTimer),busy:!!writing||!!benchUI?.busy||!!centerFrame?.active||!!centerFrame?.applied||updating}),
  save:async (i,mv,pack,expected)=>{await sendSetting(board.points,'OFF','CAL',`${i} ${mv} ${pack}`,expected);const start=performance.now();while(writing&&performance.now()-start<4600)await new Promise(r=>setTimeout(r,80));if(!calFrame||calFrame.mask!==expected.mask||calFrame.values.join(',')!==expected.values.join(','))throw Error('Запись не подтверждена')}
});
calUI.update();

function resetConsent() {
  stopCenter();
}
function clearLimits(keepDraft=false) {
  clearTimeout(limitExpiry)
  if (pendingLimitsRead) diagnosticsReport?.result('limitsRead', false)
  if(pendingLimitsRead)show('limitsResult','Нет свежих данных платы.')
  else if (limitFrame && !writing) show('limitsResult','')
  pendingLimitsRead=false
  limitFrame=null
  if(!keepDraft || !(limitsDirty || limitsConflict))loadLimitForm(null)
  $('restoreLimits').hidden=$('restoreLimits').disabled=true
  $('editLimits').disabled=true
  resetConsent()
  $('readLimits').disabled=$('writeLimits').disabled=true
  show('limitsHint','Для записи нужен свежий статус Service.')
}
function limitsButtons() {
  const now=performance.now()
  const blocked=writing ? 'Идёт запись.' : pendingLimitsRead?'Считываю настройки…':benchUI?.busy||centerFrame?.active||centerFrame?.applied ? 'Центрирование активно.' :
    board?.role==='R' ? 'Main · только просмотр профиля.' :
    !board || board.role!=='S' || !limitFrame || limitFrame.id!==board.id ||
    now-board.at>2500 || now-limitFrame.at>2500 ? 'Для записи нужен свежий статус Service.' :
    !reader || !serialOutput || serialOutput.locked ? 'Порт недоступен для записи.' : ''
  const damaged=limitFrame?.data==='BAD'
  $('restoreLimits').hidden=!damaged || board?.role!=='S'
  $('restoreLimits').disabled=!!blocked || !damaged
  $('editLimits').disabled=!!blocked||damaged
  const reason=blocked||(damaged?'Профиль повреждён. Стенд заблокирован до восстановления.':
    limitsConflict?'Профиль изменился. «Считать с платы» заменит черновик.':
    !formLimits()?'Исправьте значения.':'')
  $('writeLimits').disabled=!!reason
  $('readLimits').disabled=!!writing||pendingLimitsRead||!!benchUI?.busy||!!centerFrame?.active||!!centerFrame?.applied||!reader||!board||!limitFrame||limitFrame.id!==board.id||now-limitFrame.at>2500
  const text=reason || ''
  if ($('limitsHint').textContent!==text) show('limitsHint',text)
}
function observeLimits(raw) {
  const frame=MQDRProtocol.usb(raw)
  if (!frame) return clearLimits(true)
  const {role,id,data}=frame
  if (role!==board?.role || id!==board.id) return
  const p=decodeLimits(data)
  if (!p && data!=='BAD' && data!=='NONE') return clearLimits(true)
  const requested=pendingLimitsRead
  if (requested) diagnosticsReport?.result('limitsRead', data!=='BAD')
  if (data!==limitFrame?.data||requested) {
    const incoming=data==='NONE'?defaults.limits:p
    if(requested || !limitsDirty && !limitsConflict || writing?.limits===data || data==='BAD') {
      loadLimitForm(incoming)
    } else if(encodeLimits(incoming)!==draftBase) {
      limitsConflict=true
      show('limitStatus','Профиль на плате изменился. Считайте настройки заново.')
      $('limitStatus').classList.add('error')
    }
    resetConsent()
    if (!writing) show('limitsResult',requested?(data==='BAD'?'Ошибка чтения профиля платы.':'Настройки считаны с платы.'):data==='BAD'?'Ошибка чтения профиля платы.':'')
    pendingLimitsRead=false
  }
  limitFrame={id,data,at:performance.now()}
  clearTimeout(limitExpiry)
  limitExpiry=setTimeout(()=>clearLimits(true),2500)
  if (writing?.verify===id && writing.limits) {
    if (role!=='S' || data!==writing.limits) return boardError()
    confirmSetting()
    $('points').disabled=$('editLimits').disabled=false
    show('limitsResult','Профиль записан и сверён с платой.')
    show('boardState','Service · профиль ограничений подтверждён. Калибровка не менялась.')
    boardButton()
  }
  limitsButtons()
  centerButtons()
}
$('readLimits').onclick=()=>{limitsButtons();if($('readLimits').disabled)return;pendingLimitsRead=true;show('limitsResult','Считываю настройки…');limitsButtons()}
$('writeLimits').onclick=()=>{
  limitsButtons()
  if ($('writeLimits').disabled) return
  $('txReady').checked=false
  sendSetting(board.points,board.tx,'LIMITS',encodeLimits(formLimits()))
}

$('restoreLimits').onclick=()=>{
  limitsButtons()
  if($('restoreLimits').disabled || $('restoreLimits').hidden)return
  const current=board
  if(!window.confirm('Заменить повреждённый профиль? Газ Clip 0%, все сервоприводы 1000–2000 мкс. Перед использованием проверьте ограничения.'))return
  limitsButtons()
  if(board!==current || $('restoreLimits').disabled || $('restoreLimits').hidden)return
  sendSetting(board.points,board.tx,'LIMITS',encodeLimits({...defaults.limits,percent:0}))
}

// Common bench component, with USB transport adapter.
function centerAvailable(){
  const now=performance.now();return !!(reader&&serialOutput&&board?.role==='S'&&!writing&&!updating&&!demoTimer&&
    limitFrame?.id===board.id&&limitFrame.data!=='BAD'&&now-limitFrame.at<2500&&now-board.at<2500&&
    centerFrame?.id===board.id&&now-centerFrame.at<600&&!$('bench').hidden)
}
function benchState(){
  const p=limitFrame?.data==='NONE'?defaults.limits:decodeLimits(limitFrame?.data||'');
  return {ready:centerAvailable(),token:board?.id,edges:p?.servos.flat(),profile:p,fullRange:motorFrame?.id===board?.id&&motorFrame?.version===2&&performance.now()-motorFrame.at<1500,busy:!!writing||updating,
    trim:trimFrame?.id===board?.id&&trimFrame&&performance.now()-trimFrame.at<2500?trimFrame.data:null,
    motor:motorFrame?.id===board?.id&&motorFrame&&performance.now()-motorFrame.at<1500,
    active:!!centerFrame?.active,channel:centerFrame?.channel??-1,applied:centerFrame?.applied??0}
}
function centerButtons(){benchUI?.update()}
function stopCenter(reason){benchUI?.stop(reason)}
function observeTrim(raw){
  const frame=MQDRProtocol.usb(raw)
  if(!frame||frame.role!==board?.role||frame.id!==board.id)return
  const {role,id,data}=frame
  trimFrame={id,data,at:performance.now()}
  if(writing?.verify===id&&writing.trim){
    if(role!=='S'||data!==writing.trim)return boardError()
    confirmSetting();$('points').disabled=false;boardButton();
  }
  centerButtons();
}
function observeMotor(raw){
  const frame=MQDRProtocol.usb(raw)
  if(!frame||frame.id!==board?.id)return
  motorFrame={id:frame.id,version:frame.version,at:performance.now()}
  centerButtons()
}
function observeCenter(raw){
  const frame=MQDRProtocol.usb(raw)
  if(!frame){stopCenter('Ошибка статуса USB');centerFrame=null;centerButtons();return;}
  if(board?.role!=='S'||frame.id!==board.id)return
  const {id,active,channel,applied}=frame
  centerFrame={id,active,channel,applied,at:performance.now()}
  clearTimeout(centerTimer);centerTimer=setTimeout(()=>{stopCenter('Нет связи с платой');centerFrame=null;centerButtons()},600);
  centerButtons();boardButton();
}
async function centerWrite(body,stream){
  const begin=performance.now();while(stream?.locked&&performance.now()-begin<180)await new Promise(r=>setTimeout(r,20));
  if(!stream||stream!==serialOutput||stream.locked)throw Error('USB занят');
  const writer=stream.getWriter();try{await writer.write(new TextEncoder().encode(body+' '+crcHex(body)+'\n'))}finally{writer.releaseLock()}
}
benchUI=createBenchController($('benchShared'),{
  state:benchState,change:()=>boardButton(),
  command:async(kind,ch,us,id)=>{
    const stream=serialOutput;
    if(board?.id!==id)throw Error('Сеанс изменился');
    const body=ch===3?`M1 ${kind} ${id}${kind==='HOLD'?' '+us:''}`:
      kind==='HOLD'?`C2 HOLD ${id} ${ch} ${us}`:`C1 ${kind} ${id}${kind==='ARM'?' '+ch:''}`;
    await centerWrite(body,stream);
  },
  save:async (record,id)=>{if(board?.id!==id||!centerAvailable())throw Error('Нет свежего статуса');await sendSetting(board.points,board.tx,'TRIM',record)}
});
centerButtons();
document.addEventListener('visibilitychange',()=>{if(document.hidden)resetConsent()});
window.addEventListener('pagehide',resetConsent);

// Connection overview only reads the USB session. Each destination checks its own commands.
function onboardingRefresh() {
  if ($('onboarding').hidden || document.hidden) return
  const state=$('diagnostics').dataset.state
  const now=performance.now()
  const current=state==='reading' && reader && board && MQDRDeviceState.isFresh(now,board.at,2500)
  const main=current && board.role==='R'
  const fresh=(frame,age=2500)=>frame?.id===board.id && MQDRDeviceState.isFresh(now,frame.at,age)
  function onboardingText(key,value) {
    const id='onboarding'+key
    if ($(id).textContent!==value) show(id,value)
  }
  function onboardingGuide(mode,next,read,access,target='') {
    onboardingText('Mode',mode)
    onboardingText('Next',next)
    onboardingText('Read',read)
    onboardingText('Access',access)
    const go=$('onboardingGo')
    go.hidden=!target
    if (target) {
      go.dataset.page=target
      onboardingText('Go','Открыть «'+$(target+'Tab').textContent+'»')
    }
  }
  $('onboardingDetails').hidden=!current
  if (state==='demo') return onboardingGuide('Демо',
    'Проверьте каналы на примере. Для подключения платы остановите демо.',
    'Данные смоделированы. Чтение и запись по USB отключены.','', 'monitor')
  if (state==='busy') return onboardingGuide($('status').textContent,
    'Дождитесь завершения операции.','Нет актуальных параметров.','')
  if (state!=='reading') return onboardingGuide('Нет связи',
    !supported ? 'Для работы без USB выберите «Демо» в меню ⋯.' :
    ($('openKnown').hidden ? 'Подключите плату кабелем передачи данных и нажмите «Подключить USB».' :
    'Выберите порт вверху и нажмите «Подключить». Новый порт можно выбрать в меню ⋯.')+' Без платы выберите «Демо» в меню ⋯.',
    'Для чтения и записи нужна связь с платой.',interrupted ? $('boardState').textContent : '')
  if (!current) return onboardingGuide('Режим неизвестен',
    'Дождитесь статуса платы. Если он не появился, проверьте порт и версию прошивки.',
    board ? 'Статус платы устарел.' : $('boardState').textContent,
    'Без свежего статуса параметры не подтверждены. Запись и стенд недоступны.','diagnostic')

  const profile=fresh(limitFrame)
  const damaged=profile && limitFrame.data==='BAD'
  const calibration=fresh(calFrame)
  const blocked=writing ? 'Идёт запись. Не отключайте USB.' :
    benchUI?.busy || centerFrame?.active || centerFrame?.applied ? 'Завершите работу на стенде.' :
    !serialOutput || serialOutput.locked ? 'Порт недоступен для записи.' : ''
  const edit=!main && !blocked
  const partial=!profile || !calibration || !board.tx
  onboardingGuide(main?'Main · только чтение':'Service · настройка',
    writing ? 'Дождитесь подтверждения платы.' : main ? 'Откройте монитор для проверки каналов приёмника.' :
    damaged ? 'Проверьте возможность восстановления профиля.' :
    !profile ? 'Дождитесь профиля ограничений. Если он не поступает, проверьте диагностику USB.' :
    'Сверьте ограничения газа и сервоприводов с настройками модели.',
    damaged ? 'Ошибка чтения профиля.' : partial ? 'Параметры прочитаны частично.' : 'Профиль, калибровка и телеметрия прочитаны.',
    main ? 'Для записи настроек и работы на стенде нужен Service.' :
    blocked || 'Выберите раздел для настройки. Запись выполняется внутри раздела.',
    writing ? '' : main ? 'monitor' : profile ? 'limits' : 'diagnostic')

  const limits=!profile ? 'Нет свежего профиля L1. Проверьте поддержку ограничений.' :
    damaged ? 'Профиль повреждён. Редактирование заблокировано.' :
    (limitFrame.data==='NONE' ? 'Значения по умолчанию.' : 'Профиль прочитан.')+
    (edit ? ' '+($('limitsHint').textContent || 'Доступно редактирование.') : '')
  onboardingText('Limits',limits)
  onboardingText('Cal',!calibration ?
    (board.points?'Прочитаны две точки V7. ':'')+'Нет свежих данных V8. Для записи точек нужен Service.' :
    'Точек сохранено: '+(calFrame.mask===3?2:calFrame.mask?1:0)+' из 2.'+
    (edit ? (!liveADC || now-liveADC.at>1000 ? 'Для записи нужен свежий замер ADC.' : 'Можно сверить замер с мультиметром.') : ''))
  onboardingText('Tx',!board.tx ? 'Нет статуса. Нужен статус телеметрии Service.' :
    board.txLabel+(edit && !$('txReady').disabled ? '. Для переключения подтвердите условия в разделе.' : ''))
  onboardingText('Bench',main ? 'Недоступен в Main.' : blocked || (damaged ? 'Сначала восстановите профиль.' :
    !profile ? 'Нужен свежий профиль ограничений.' : !fresh(centerFrame,600) ? 'Нет свежего статуса стенда C1.' :
    'Проверьте условия безопасности в разделе.'))
}

$('onboardingGo').onclick=()=>{
  navigate($('onboardingGo').dataset.page)
  $('pageTitle').focus()
}
const onboardingObserver=new MutationObserver(onboardingRefresh)
onboardingObserver.observe($('onboarding'),{attributes:true,attributeFilter:['hidden']})
onboardingObserver.observe($('diagnostics'),{attributes:true,attributeFilter:['data-state']})
onboardingObserver.observe($('boardState'),{childList:true})
document.addEventListener('visibilitychange',onboardingRefresh)
// V8 and C1 may expire while the main board status keeps arriving.
setInterval(onboardingRefresh,250)
onboardingRefresh()
