// Local HTTP mock and disposable Chrome only; no physical board or external network.
import {spawn} from 'node:child_process'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {checkFooter} from './footer.mjs'
import {readings,serviceRead} from './browser_read_fixture.mjs'
const html=readFileSync('bridge/main/service_wifi.html'),bench=readFileSync('configurator/bench.js'),calibration=readFileSync('configurator/calibration.js')
const dir=mkdtempSync(join(tmpdir(),'mqdr-wifi-ui-'))
let adc=1400,mask=0,anchors=[1300,9000,1800,12600],token='abcd1234',points='NONE',limits='NONE',trim='150015001500',tx='OFF',active=false,ch=0,applied=0,last=0,broken=false
let corruptStatus=false,reading=null,posts=0
const protocolScript=readFileSync('configurator/protocol.js')
const deviceStateScript=readFileSync('configurator/device_state.js')
const limitsScript=readFileSync('configurator/limits.js')
const log=[],attempts=[]
function crc(s){let c=-1;for(const x of s){c^=x.charCodeAt(0);for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (~c>>>0).toString(16).padStart(8,'0')}
function rotate(){token=(parseInt(token,16)+1).toString(16)}
function tick(){if(active&&Date.now()-last>=300){active=false;applied=0;rotate()}}
const srv=createServer((q,r)=>{
 tick()
 if(q.method==='POST')posts++
 if(q.url==='/'){r.setHeader('content-type','text/html; charset=utf-8');return r.end(html)}
 if(q.url==='/protocol.js'){r.setHeader('content-type','application/javascript');return r.end(protocolScript)}
 if(q.url==='/device_state.js'){r.setHeader('content-type','application/javascript');return r.end(deviceStateScript)}
 if(q.url==='/limits.js'){r.setHeader('content-type','application/javascript');return r.end(limitsScript)}
 if(q.url==='/bench.js'){r.setHeader('content-type','application/javascript');return r.end(bench)}
 if(q.url==='/calibration.js'){r.setHeader('content-type','application/javascript');return r.end(calibration)}
 if(broken){r.statusCode=503;return r.end('offline')}
 if(q.url==='/api/status'){
  const state=reading??{token,points,tx,limits,trim,mask,anchors,adc}
  const fw='FW1 S '+state.token+' '+state.firmware
  const data=serviceRead(state)+(state.firmware?fw+' '+crc(fw)+'\n':'')
  return r.end((corruptStatus?data.replace('NONE','BAD'):data)+'B1 S '+state.token+' '+Number(active)+' '+ch+' '+applied+'\n')
 }
 if(q.url!=='/api/command'||q.method!=='POST'||q.headers['x-mqdr-service']!=='1'){r.statusCode=403;return r.end()}
 let input='';q.on('data',x=>input+=x);q.on('end',()=>{
  const body=input.slice(0,-9)
  if(input!==body+' '+crc(body)){r.statusCode=400;return r.end()}
  const [type,action,id,value,us]=body.split(' ')
  attempts.push(body)
  if(id!==token||(!['B1','V7/1','V8','L1','T1'].includes(type))){r.statusCode=403;return r.end()}
  log.push(body)
  if(type==='B1'){
   if(action==='ARM'&&!active){active=true;ch=+value;applied=ch===3?1000:1500;last=Date.now()}
   else if(action==='HOLD'&&active&&ch===+value){const l=limits==='NONE'?'C100100020001000200010002000':limits;const cap=+l.slice(1,4);const edges=l.slice(4).match(/.{4}/g).map(Number);applied=ch===3?l[0]==='S'?1000+Math.floor((+us-1000)*cap/100):Math.min(+us,1000+10*cap):Math.max(edges[ch*2],Math.min(edges[ch*2+1],+us));last=Date.now()}
   else if(action==='STOP'){active=false;applied=0;rotate()}
  }else if(!active){
   if(type==='L1')limits=value
   else if(type==='T1')trim=value
   else if(type==='V8'){const i=+value;if(+us!==adc){r.statusCode=409;return r.end()}anchors[i*2]=adc;anchors[i*2+1]=+body.split(' ')[5];mask|=1<<i;points=mask===3?anchors.join(','):'NONE';tx='OFF'}
   else if(action==='SET'){points=value;tx='OFF'}
   else if(action==='TX')tx=value==='1'?'ON':'OFF'
   rotate()
  }
  r.statusCode=202;r.end('Queued')
 })
})
srv.listen(0,'127.0.0.1');await once(srv,'listening')
const chrome=spawn(process.env.CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',['--headless','--mute-audio','--disable-background-networking','--no-first-run','--user-data-dir='+dir,'--remote-debugging-pipe','about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']})
let id=0,sessionId,buffer=''
const requests=new Map()
chrome.stdio[4].setEncoding('utf8').on('data',chunk=>{
 const lines=(buffer+chunk).split('\0');buffer=lines.pop()
 for(const m of lines){const msg=JSON.parse(m);requests.get(msg.id)?.(msg);requests.delete(msg.id)}
})
function send(method,params={}){return new Promise((ok,no)=>{const k=++id,t=setTimeout(()=>no(Error(method)),10000);requests.set(k,r=>{clearTimeout(t);r.error?no(Error(r.error.message)):ok(r.result)});chrome.stdio[3].write(JSON.stringify({id:k,sessionId,method,params})+'\0')})}
async function run(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description);return r.result.value}
async function wait(expr){for(let i=0;i<60;i++){if(await run(expr))return;await new Promise(r=>setTimeout(r,100))}throw Error(expr)}
async function buttonDown(id='hold'){const point=await run("(()=>{const e=b('"+id+"');e.scrollIntoView({block:'center'});let r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()")
 await send('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});return point}
try{
 const {targetId}=await send('Target.createTarget',{url:'about:blank'});sessionId=(await send('Target.attachToTarget',{targetId,flatten:true})).sessionId
 await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:375,height:812,mobile:true,deviceScaleFactor:1})
 await send('Page.navigate',{url:'http://127.0.0.1:'+srv.address().port+'/'})
 await wait("document.getElementById('online')?.textContent==='Подключено к Service'")
 await run("window.b=id=>document.querySelector('[data-id=\"'+id+'\"]')")
 assert.equal(await run("document.documentElement.scrollWidth<=375 && b('motor').disabled && b('saveCenters').disabled && $('voltage').textContent==='≈ 9,72 В' && $('calstate').textContent.includes('0/2')"),true)
 assert.equal(await run("['saveCenters','resetCenters','servoStop'].every(id=>b(id).offsetTop===b('servoStop').offsetTop && b(id).offsetHeight>=44) && b('resetCenters').disabled"),true)
 const sample=(mv,volts)=>wait(`$('online').textContent==='Подключено к Service' &&
   $('adc').textContent==='ADC ${mv} мВ' && $('voltage').textContent==='${volts} В' && $('calstate').textContent.includes('2/2')`)
 const cleared="$('adc').textContent==='Нет свежих данных ADC' && $('voltage').textContent==='—'"
 const footer=value=>wait("$('connectedFirmware').textContent==='Прошивка: "+value+"'")
 await footer('неизвестна')
 reading={...readings.fresh,firmware:'1.0.0-service-bench'}
 await footer('1.0.0-service-bench')
 await checkFooter(send,run)
 reading=readings.fresh
 await footer('неизвестна')
 await sample(1500,'10,50')
 reading=readings.silent
 await wait(cleared+" && $('online').textContent==='Подключено к Service' && $('calstate').textContent.includes('2/2')")
 reading=readings.fresh
 await sample(1500,'10,50')
 reading=readings.restarted
 // Check the first new session immediately, before normal sample expiry can mask a retained value.
 await wait(`token==='${reading.token}'`)
 assert.equal(await run(cleared+" && $('online').textContent==='Подключено к Service'"),true)
 reading={...readings.recovered,firmware:'1.0.0-bench'}
 await footer('1.0.0-bench')
 await sample(1600,'11,20')
 broken=true
 await wait(cleared+" && $('online').textContent==='Нет связи с платой' && $('calstate').textContent==='Калибровка: —'")
 await footer('нет подключения')
 broken=false
 await sample(1600,'11,20')
 reading=null
 await wait("$('voltage').textContent==='≈ 9,72 В' && $('calstate').textContent.includes('0/2')")
 assert.equal(posts,0)
 console.log('PASS Wi-Fi read-only diagnostics: sample expiry, new session, link loss and recovery')
 // Successful HTTP responses with bad CRC must not refresh the last good snapshot.
 corruptStatus=true
 await wait("$('online').textContent==='Нет связи с платой' && !token && !adcTime && $('tx').disabled")
 assert.deepEqual(attempts,[])
 corruptStatus=false
 await wait("connected() && calRecord && adcTime && $('online').textContent==='Подключено к Service'")
 await run("window.k=id=>document.querySelector('[data-cal=\"'+id+'\"]');k('input0').value='9800';k('input0').dispatchEvent(new Event('input'))")
 await wait("!k('save0').disabled && k('save1').disabled")
 await run("k('save0').click()")
 await wait("k('status0').textContent==='Откалибровано' && k('status1').textContent==='Не откалибровано' && $('result').textContent.startsWith('Подтверждено')");assert.equal(await run("$('calstate').textContent.includes('1/2') && $('voltage').textContent==='≈ 9,80 В'"),true);assert.equal(mask,1);assert.deepEqual(anchors,[1400,9800,1800,12600]);adc=1800;
 await run("k('input1').value='12600';k('input1').dispatchEvent(new Event('input'))")
 await wait("k('save0').disabled && !k('save1').disabled")
 await run("k('save1').click()")
 await wait("k('status1').textContent==='Откалибровано' && $('result').textContent.startsWith('Подтверждено')");assert.equal(mask,3);assert.equal(points,'1400,9800,1800,12600')
 await wait("$('calstate').textContent.includes('2/2') && $('voltage').textContent==='12,60 В'")
 adc=1350
 await wait("$('adc').textContent.includes('вне опорных') && $('voltage').textContent.startsWith('≈ ')")
 adc=1800
 await run("window.edit=(id,v)=>{const e=$(id);e.value=v;e.dispatchEvent(new Event('input'))}")
 const beforeInvalid=log.length
 for(const value of ['', '-1', '1.5', '101']){
  assert.equal(await run(`edit('percent','${value}');$('savelimits').click();$('savelimits').disabled`),true)
 }
 assert.equal(await run("edit('percent','0');!$('savelimits').disabled"),true)
 assert.equal(await run("edit('s0','1500');$('savelimits').disabled"),true)
 assert.equal(log.length,beforeInvalid)
 await run("edit('percent','60');[1100,1900,1200,1800,1300,1700].forEach((v,i)=>edit('s'+i,v));$('savelimits').click()")
 await wait("$('limitResult').textContent.startsWith('Подтверждено') && !$('reload').disabled")
 const saved='C060110019001200180013001700'
 assert.equal(limits,saved)
 // Hold an already started poll and the next one independently.
 await run(`edit('percent','33');window.originalFetch=window.fetch;window.replies=[];
  window.fetch=async (...args)=>{
   const response=await originalFetch(...args);
   if(args[0]==='/api/status')await new Promise(resolve=>replies.push(resolve));
   return response;
  }`)
 await wait("replies.length===1 && $('limitsstate').textContent.includes('не сохранены')")
 await run("$('reload').click();replies.shift()()")
 await wait("replies.length===1")
 assert.equal(await run("$('percent').value==='33' && $('percent').matches(':disabled') && $('s5').matches(':disabled') && $('savelimits').disabled && $('reload').disabled"),true)
 await run("window.fetch=originalFetch;replies.shift()()")
 await wait("$('percent').value==='60' && $('limitResult').textContent.includes('считаны') && !$('reload').disabled && !$('savelimits').disabled")
 await run("edit('percent','42')")
 limits='S035'+saved.slice(4);rotate()
 await wait("$('limitsstate').textContent.includes('Конфликт')")
 assert.equal(await run("$('percent').value==='42' && $('savelimits').disabled && !$('reload').disabled"),true)
 await run("$('reload').click()")
 await wait("$('percent').value==='35' && $('limitmode').value==='scale' && !$('reload').disabled")
 limits='BAD';rotate()
 await wait("!$('repair').hidden && $('repair').disabled && $('percent').matches(':disabled') && b('risk').disabled && b('s0').disabled")
 assert.equal(await run("$('percent').value"),'0')
 assert.equal(limits,'BAD')
 await run("$('repairOk').click();$('repair').click()")
 await wait("$('repair').hidden && $('limitResult').textContent.startsWith('Подтверждено') && !$('percent').matches(':disabled')")
 assert.equal(limits,'C000100020001000200010002000')
 limits=saved;rotate()
 await wait("$('percent').value==='60' && $('s0').value==='1100'")
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:850,mobile:false,deviceScaleFactor:1})
 assert.equal(await run("['Элероны · CH1','Руль высоты · CH2','Руль направления · CH4'].every(x=>$('benchShared').textContent.includes(x))"),true)
 const centers=[1523,1475,1550],startWrites=attempts.length
 for(const servo of [0,1,2]){
  const start=log.length
  await wait(`!b('s${servo}').disabled`)
  await run(`b('s${servo}').value='${centers[servo]}';b('s${servo}').dispatchEvent(new Event('input'))`)
  await wait(`arm && applied===${centers[servo]} && !b('saveCenters').disabled`)
  assert.ok(log.slice(start).filter(x=>x.startsWith('B1 HOLD ')).every(x=>x.split(' ').slice(-2,-1)[0]===String(servo)))
  if(servo<2){
   await run("window.dispatchEvent(new Event('blur'))")
   await wait("!arm && !applied && !b('s0').disabled")
  }
 }
 await run("b('saveCenters').click();b('saveCenters').click()")
 await wait("!arm && !applied && b('result').textContent.includes('Центры сохранены') && b('saveCenters').disabled")
 assert.equal(trim,centers.join(''))
 assert.equal(attempts.slice(startWrites).filter(x=>x.startsWith('T1 SET ')).length,1)
 const beforeReset=attempts.length
 await run("b('s0').value='1510';b('s0').dispatchEvent(new Event('input'))")
 await wait("arm && applied===1510 && !b('resetCenters').disabled")
 await run("b('resetCenters').click()")
 await wait("!arm && !applied && !b('s0').disabled && b('s0').value==='1523' && b('resetCenters').disabled")
 assert.equal(attempts.slice(beforeReset).some(x=>x.startsWith('T1 SET ')),false)
 assert.equal(trim,centers.join(''))
 await run("b('s1').value='1800';b('s1').dispatchEvent(new Event('input'))")
 await wait("arm && applied===1800 && b('saveCenters').disabled && b('s1').min==='1200' && b('s1').max==='1800'")
 const beforeStop=trim;await run("b('servoStop').click()")
 await wait("!arm && !applied && b('s0').value==='1523' && b('s1').value==='1475' && b('s2').value==='1550' && b('saveCenters').disabled && b('servoStop').disabled")
 assert.equal(trim,beforeStop)
 await run("b('risk').click()")
 await wait("arm && applied===1000 && b('motor').disabled")
 await wait("!b('motor').disabled && b('motor').value==='0'")
 assert.equal(active,true);assert.equal(applied,1000)
 await run("b('motor').value='60';b('risk').click()")
 await wait("!arm && !applied && !b('risk').checked && b('motor').value==='0' && b('motor').disabled")
 await run("b('risk').click()")
 await wait("!b('motor').disabled && applied===1000")
 const p=await buttonDown('motor');await wait("arm");await run("b('motor').value='100';b('motor').dispatchEvent(new Event('input'))");await wait("applied===1600 && b('motorValue').textContent==='100%' && b('motorStatus').textContent.includes('60%')")
 await send('Input.dispatchMouseEvent',{type:'mouseReleased',...p,button:'left',clickCount:1});await new Promise(r=>setTimeout(r,350));assert.equal(applied,1600);assert.equal(await run("b('risk').checked && b('motor').value==='100'"),true)
 // Lose the link while a nonzero ESC command is applied. Reconnect without consent.
 broken=true
 await wait("$('online').textContent==='Нет связи с платой'")
 tick();assert.equal(active,false);assert.equal(applied,0)
 assert.equal(await run("!b('risk').checked && b('motor').disabled && b('motor').value==='0'"),true)
 const afterLoss=attempts.length
 broken=false
 await wait("!b('risk').disabled && !b('risk').checked && b('motor').disabled")
 await new Promise(r=>setTimeout(r,600))
 assert.equal(attempts.slice(afterLoss).some(x=>/^B1 (ARM|HOLD) /.test(x)),false)
 assert.equal(active,false)
 await run("b('risk').click()")
 await wait("arm && applied===1000 && b('motor').value==='0'")
 await run("b('motorStop').click()");await wait("!arm && !applied && !b('risk').checked && b('motor').value==='0'")
 await wait("!b('s0').disabled")
 await run("b('s0').value='1500';b('s0').dispatchEvent(new Event('input'))")
 await wait("arm");broken=true
 await wait("$('online').textContent==='Нет связи с платой'")
 tick();assert.equal(active,false);assert.equal(await run("b('s0').disabled && !b('risk').checked"),true)
 console.log('PASS Service local UI: mobile, verified calibration/limits, stale poll, conflict, recovery, ESC disconnect, shared servo sliders, combined save and readback, disconnect, ESC consent, retained throttle and explicit zero reset')
}finally{
 chrome.kill('SIGTERM');await once(chrome,'exit').catch(()=>{});srv.close();rmSync(dir,{recursive:true,force:true})
}
