'use strict';
// Shared Service bench UI: USB and Wi-Fi supply only status, command, and save adapters.
globalThis.createBenchController = function(root, adapter) {
  const $=id=>root.querySelector('[data-id="'+id+'"]');
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const servoNames=['Элероны','Руль высоты','Руль направления'],servoChannels=[1,2,4];
  root.innerHTML=`<h2>Сервоприводы</h2><p class="bench-note">Один канал за раз. Ползунки используют сохранённые пределы. Центр можно сохранить внутри допустимого диапазона 1300–1700 мкс. Питание приводов должно быть проверено.</p>
    ${[0,1,2].map(i=>`<label class="bench-servo">
      <span>${servoNames[i]} · CH${servoChannels[i]}</span><output data-id="v${i}">1500 мкс</output>
      <input type="range" min="1300" max="1700" step="1" value="1500" data-id="s${i}" disabled>
      <small data-id="stored${i}">Сохранено: —</small>
    </label>`).join('')}
    <div class="bench-row">
      <button data-id="saveCenters" disabled>Сохранить центры</button>
      <button data-id="resetCenters" disabled>Сброс</button>
      <button data-id="servoStop" disabled>СТОП</button>
    </div>
    <p class="bench-note" data-id="status" role="status">Ожидание Service</p><p data-id="result" role="status"></p><hr><h2>Тест двигателя (ESC)</h2><p class="bench-warning">Снимите пропеллер, закрепите модель. Не соединяйте +5 В внешнего питания с USB. Полный газ может вызвать быстрый нагрев. После подтверждения дождитесь готовности ESC на нулевом газе. Затем установите газ ползунком. СТОП или снятие галочки сбрасывает газ в ноль. Суммарный сеанс не более 15 секунд.</p><label><input type="checkbox" data-id="risk" disabled> Я понимаю риски и снял пропеллер</label><p class="bench-note" data-id="motorLimit">Ограничение: —</p><label>Газ (вход) <output data-id="motorValue">0%</output><input type="range" min="0" max="100" step="1" value="0" data-id="motor" disabled></label><button data-id="motorStop" disabled>СТОП</button><p data-id="motorStatus" role="status">Выход выключен</p>`;
  let draft=[1500,1500,1500],stored=null,dirty=[false,false,false],run=null,pending=false,saving=false,sequence=0,stopping=null,motorLatched=false;
  let generation=0,stopCheck=null;
  const state=()=>adapter.state();
  const text=(id,value)=>{const e=$(id);if(e.textContent!==value)e.textContent=value};
  const bounds=(s,i)=>s.fullRange?[s.edges?.[2*i]??1000,s.edges?.[2*i+1]??2000]:[Math.max(1300,(s.edges?.[2*i]??1000)+1),Math.min(1700,(s.edges?.[2*i+1]??2000)-1)];
  const valid=(s,i,v)=>{const [lo,hi]=bounds(s,i);return Number.isInteger(v)&&v>=lo&&v<=hi};
  const validCenter=(s,i,v)=>valid(s,i,v)&&v>=1300&&v<=1700&&v>(s.edges?.[2*i]??1000)&&v<(s.edges?.[2*i+1]??2000);
  // Unedited channels come from the board, even if a slider was clamped for display.
  const centers=s=>draft.map((v,i)=>dirty[i]?v:s.trim==='BAD'?1500:Number(s.trim.slice(4*i,4*i+4)));
  const motorRequest=(s,pct)=>{const cap=s.profile?.percent??0,raw=1000+10*pct;if(s.fullRange)return raw;return s.profile?.mode==='scale'?1000+Math.floor((raw-1000)*cap/100):Math.min(raw,1000+10*cap)};
  const busy=()=>!!run||pending||saving||!!stopping;
  const motorReady=()=>run?.ch===3&&!!run.zeroAt&&Date.now()-run.zeroAt>=2000;
  const notify=()=>{render();adapter.change?.()};
  function render(){
    const s=state(),lock=!!s.active||!!s.applied||pending||!!run||!!stopping;
    for(let i=0;i<3;i++){
      const [lo,hi]=bounds(s,i),slider=$('s'+i);slider.min=lo;slider.max=hi;
      if(!run&&!valid(s,i,draft[i])){draft[i]=Math.max(lo,Math.min(hi,stored?.[i]??1500));dirty[i]=false;}
      if(Number(slider.value)!==draft[i])slider.value=draft[i];
      text('v'+i,draft[i]+' мкс');text('stored'+i,'Сохранено: '+(stored?.[i]??'—')+(stored?' мкс':''));
      slider.disabled=!s.ready||!s.trim||saving||s.busy||$('risk').checked||(lock&&run?.ch!==i);
    }
    const blocked=!s.ready||!s.trim||saving||s.busy||$('risk').checked||!dirty.some(Boolean)||
      (lock&&!(run?.ch<3&&run.id===s.token&&(!(s.active||s.applied)||s.channel===run.ch)));
    $('saveCenters').disabled=blocked||(run&&!dirty[run.ch])||!centers(s).every((v,i)=>validCenter(s,i,v));
    $('resetCenters').disabled=blocked||!stored||s.trim!==stored.join('')||!stored.every((v,i)=>validCenter(s,i,v));
    $('servoStop').disabled=saving||run?.ch===3||$('risk').checked||(!run&&!pending&&!(s.ready&&s.channel<3&&(s.active||s.applied))&&!dirty.some(Boolean));
    $('risk').disabled=!s.ready||!s.motor||saving||s.busy||(lock&&run?.ch!==3);
    $('motor').disabled=!s.ready||!s.motor||!$('risk').checked||saving||s.busy||!motorReady();
    $('motorStop').disabled=!$('risk').checked&&run?.ch!==3&&!(s.ready&&s.channel===3&&(s.active||s.applied));
    text('motorValue',$('motor').value+'%');
    text('motorLimit',s.profile?'Ограничение: '+(s.profile.mode==='scale'?'Scale':'Clip')+' '+s.profile.percent+'%':'Ограничение: —');
    text('status',run&&run.ch<3?(s.active&&s.channel===run.ch?servoNames[run.ch]+' · '+s.applied+' мкс':'Ожидание подтверждения…'):
      (s.active||s.applied)&&s.channel<3?'Активен сервопривод · '+s.applied+' мкс':s.ready?(s.fullRange?'Готово':'Service не поддерживает полный диапазон'):'Нужен подключённый Service с поддержкой стенда');
    text('motorStatus',run?.ch===3?(!motorReady()?'Инициализация ESC на 0%…':s.active&&s.channel===3?'ESC готов · выход '+Math.max(0,Math.round((s.applied-1000)/10))+'%':'Ожидание подтверждения…'):
      (s.active||s.applied)&&s.channel===3?'Активен ESC · '+s.applied+' мкс':s.motor?(s.ready?'Выход выключен':'Нет свежего статуса выхода'):'Нужен Service с поддержкой USB-теста ESC');
  }
  function update(){
    const s=state();
    if(stopCheck&&s.ready&&s.token!==stopCheck.id&&!s.active&&!s.applied)stopCheck.finish(true);
    if(s.trim&&/^[0-9]{12}$/.test(s.trim)){
      const next=s.trim.match(/.{4}/g).map(Number);
      if(!stored||next.some((v,i)=>v!==stored[i]))for(let i=0;i<3;i++)if(!dirty[i])draft[i]=next[i];
      stored=next;
    }else if(s.trim==='BAD'){stored=null;}
    if(run?.ch===3&&s.active&&s.channel===3&&s.applied===1000&&!run.zeroAt)run.zeroAt=Date.now();
    if(run&&(!s.ready||run.id!==s.token||(s.active&&s.channel!==run.ch)||(!s.active&&Date.now()-run.at>650)))stop('Тест прерван платой');
    if(!s.ready&&$('risk').checked)stop('Связь потеряна');
    render();
  }
  async function stop(message='Тест остановлен',restoreCenters=false,explicit=false){
    const s=state(),session=generation;
    // Only an explicit STOP may end a test owned by a different page.
    const remote=explicit&&s.ready&&(s.active||s.applied)&&(restoreCenters?s.channel<3:s.channel===3);
    const old=remote?{ch:s.channel,id:s.token}:run;
    run=null;sequence++;motorLatched=false;$('risk').checked=false;$('motor').value=0;
    if(restoreCenters){
      draft=stored?[...stored]:[1500,1500,1500];
      dirty=[false,false,false];
      if(!old)text('result','Восстановлены сохранённые центры');
    }
    if(old){
      text('result',explicit?'Ожидание подтверждения остановки…':message);
      if(explicit){
        // Complete on the same status update that unlocks the controls.
        if(stopCheck)return;
        const confirmation=new Promise(resolve=>{
          const finish=confirmed=>{
            clearTimeout(timer);
            stopCheck=null;
            stopping=null;
            if(generation===session)text('result',confirmed?message:'Остановка не подтверждена. Проверьте статус платы.');
            resolve();
          };
          const timer=setTimeout(()=>finish(false),3500);
          stopCheck={id:old.id,finish};
        });
        stopping=confirmation;
        notify();
        try{await adapter.command('STOP',old.ch,0,old.id)}catch{/* Status still decides. */}
        await confirmation;
      }else{
        const stopOp=(async()=>{try{await adapter.command('STOP',old.ch,0,old.id)}catch{/* Board timeout remains active. */}})();
        stopping=stopOp;
        notify();
        await stopOp;
        if(stopping===stopOp)stopping=null;
      }
    }
    notify();
  }
  async function start(ch){
    const s=state();if(run?.ch===ch)return;
    if(!s.ready||s.busy||busy()||s.applied||s.active||ch===3&&(!$('risk').checked||!s.motor)||ch<3&&(!s.trim||!valid(s,ch,draft[ch])))return;
    const r={ch,id:s.token,at:Date.now()},g=++sequence;run=r;pending=true;notify();
    try{
      await adapter.command('ARM',ch,0,r.id);
      while(run===r&&sequence===g){
        const q=state();if(!q.ready||q.token!==r.id||document.hidden||Date.now()-r.at>=(ch===3?15000:120000)||ch===3&&(!$('risk').checked||!q.motor))throw Error('Тест остановлен');
        const value=ch===3?(motorLatched&&motorReady()?motorRequest(q,Number($('motor').value)):1000):draft[ch];
        if(ch<3&&!valid(q,ch,value))throw Error('Положение вне ограничений');
        await adapter.command('HOLD',ch,value,r.id);await sleep(70);
      }
    }catch{if(sequence===g)await stop('Тест остановлен')}
    finally{pending=false;notify()}
  }
  async function save(){
    render();
    if($('saveCenters').disabled)return;
    const session=generation,oldToken=run?.id,before=state(),values=centers(before);
    saving=true;notify();
    try{
      if(run)await stop('Остановка перед сохранением');
      const start=Date.now();let s;
      while(generation===session&&Date.now()-start<3500){s=state();if(s.ready&&!s.active&&!s.applied&&!pending&&!stopping&&(!oldToken||s.token!==oldToken))break;await sleep(100)}
      if(generation!==session)return;
      s=state();if(!s.ready||s.active||s.applied||pending||stopping||oldToken&&s.token===oldToken||s.busy||!s.trim)throw Error('Не удалось подтвердить остановку');
      if((!oldToken&&s.token!==before.token)||s.trim!==before.trim)throw Error('Данные платы изменились. Проверьте центры.');
      if(!values.every((x,j)=>validCenter(s,j,x)))throw Error('Проверьте ограничения сервоприводов');
      const record=values.join(''),token=s.token;text('result','Сохраняю…');await adapter.save(record,token);
      const at=Date.now();while(generation===session&&Date.now()-at<4500){const q=state();if(q.ready&&q.token!==token&&q.trim===record&&!q.busy){dirty.fill(false);stored=values;draft=[...values];text('result','Центры сохранены');return;}await sleep(100)}
      throw Error('Запись не подтверждена');
    }catch(e){if(generation===session)text('result',e.message||'Запись не подтверждена')}
    finally{if(generation===session){saving=false;notify()}}
  }
  for(let i=0;i<3;i++){
    const slider=$('s'+i);slider.oninput=()=>{draft[i]=Number(slider.value);dirty[i]=stored?.[i]!==draft[i];render();if(!run)start(i)};
    slider.onpointerdown=e=>{if(e.isPrimary&&e.button===0&&!slider.disabled)start(i)};
  }
  $('saveCenters').onclick=save;
  $('resetCenters').onclick=()=>{
    render();
    if(!$('resetCenters').disabled)stop('Тест остановлен · восстановлены сохранённые центры',true,true);
  };
  $('servoStop').onclick=()=>stop('Тест остановлен · восстановлены сохранённые центры',true,true);$('motorStop').onclick=()=>stop('Тест остановлен',false,true);
  $('risk').onchange=()=>{if(!$('risk').checked)stop();else{$('motor').value=0;motorLatched=false;start(3);render()}};
  $('motor').oninput=()=>{if(!$('motor').disabled&&motorReady())motorLatched=true;text('motorValue',$('motor').value+'%')};
  window.addEventListener('blur',()=>stop());window.addEventListener('pagehide',()=>stop());document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
  return {update,render,stop,clear(){generation++;stopCheck?.finish(false);saving=false;stop();text('result','');stored=null;dirty=[false,false,false];draft=[1500,1500,1500];render()},get busy(){return busy()},get channel(){return run?.ch??null}};
};
