'use strict';
// One local UI for USB and Wi-Fi; the board owns the sampled ADC and stored record.
const CAL_DEFAULT=Object.freeze([1300,9000,1800,12600]);
function calValid(v,mask){
  if(!Array.isArray(v)||v.length!==4||!v.every(Number.isInteger)||!Number.isInteger(mask)||mask<0||mask>3)return false;
  const [a,p,b,q]=v,d=b-a,r=q-p,ratio=(x,y)=>67*x<=10*y&&10*y<=73*x;
  return a>=1100&&a<=1600&&b>=1601&&b<=1900&&ratio(a,p)&&ratio(b,q)&&(mask!==3||(d>=200&&ratio(d,r)))&&
    (mask&1?p>=7000&&p<=12600:a===1300&&p===9000)&&
    (mask&2?q>=7000&&q<=12600:b===1800&&q===12600);
}
function calParse(mask,text){
  if(!/^[0-3]$/.test(String(mask))||!/^\d{4},\d{4,5},\d{4},\d{4,5}$/.test(text))return null;
  const values=text.split(',').map(Number);return calValid(values,+mask)?{mask:+mask,values}:null;
}
function calEstimate(record,mv){
  const {mask,values}=record??{mask:0,values:CAL_DEFAULT};
  if(!Number.isInteger(mv)||mv<1000||mv>1900||!calValid(values,mask))return null;
  const [a,p,b,q]=values;
  if(mask===1)return Math.round(mv*p/a);
  if(mask===2)return Math.round(mv*q/b);
  return Math.round((p*(b-a)+(mv-a)*(q-p))/(b-a));
}
function createCalibrationController(root,adapter){
  const $=id=>root.querySelector('[data-cal="'+id+'"]');
  root.innerHTML=[0,1].map(i=>`<div class="cal-point"><h3>${i?'Высокое':'Низкое'} напряжение</h3><span data-cal="status${i}">Не откалибровано</span><p class="cal-anchor" data-cal="saved${i}"></p><label>Напряжение мультиметра, мВ<input type="range" min="${i?10700:7000}" max="${i?12600:11680}" step="1" data-cal="slider${i}" aria-label="${i?'Высокое':'Низкое'} напряжение, мВ"></label><label>Напряжение вручную, мВ<input type="number" min="${i?10700:7000}" max="${i?12600:11680}" step="1" inputmode="numeric" data-cal="input${i}"></label><p data-cal="adc${i}" class="cal-anchor">ADC: —</p><button type="button" data-cal="save${i}" disabled>Сохранить</button><p class="cal-anchor" data-cal="hint${i}"></p></div>`).join('');
  let edited=[false,false],last='',saving=false;
  function update(){
    const s=adapter.state(),r=s.record??{mask:0,values:[...CAL_DEFAULT]},signature=r.mask+':'+r.values.join(',');
    for(let i=0;i<2;i++){
      const a=i*2, current=$('input'+i), slider=$('slider'+i), saved=r.values[a+1];
      if(last!==signature&&!edited[i]){current.value=saved;slider.value=saved;}
      const check=!!(r.mask&(1<<i));
      $('status'+i).textContent=check?'Откалибровано':'Не откалибровано';$('status'+i).className=check?'cal-yes':'cal-no';
      $('saved'+i).textContent=(check?'Сохранено: ':'По умолчанию: ')+r.values[a]+' → '+saved+' мВ';
      const mv=s.sample, pack=Number(current.value),lo=i?1601:1100,hi=i?1900:1600;
      $('adc'+i).textContent='ADC: '+(Number.isInteger(mv)?mv+' мВ':'—')+' · диапазон '+lo+'–'+hi+' мВ';
      const v=[...r.values];v[a]=mv;v[a+1]=pack;
      const reason=!s.ready?'Нужен подключённый Service с поддержкой калибровки.':s.busy||saving?'Дождитесь окончания операции.':!Number.isInteger(mv)||mv<lo||mv>hi?'ADC вне диапазона точки.':!current.value||!calValid(v,r.mask|(1<<i))?'Проверьте напряжение мультиметра и разницу точек.':'';
      $('save'+i).disabled=!!reason; $('hint'+i).textContent=reason;
      slider.disabled=current.disabled=!!s.busy||saving;
    }
    last=signature;
  }
  for(let i=0;i<2;i++){
    const input=$('input'+i),slider=$('slider'+i);
    input.oninput=()=>{edited[i]=true;slider.value=input.value;update()};
    slider.oninput=()=>{edited[i]=true;input.value=slider.value;update()};
    $('save'+i).onclick=async()=>{
      update();if($('save'+i).disabled)return;
      const {record,sample}=adapter.state(),pack=Number(input.value),values=[...record.values];values[i*2]=sample;values[i*2+1]=pack;
      saving=true;update();try{await adapter.save(i,sample,pack,{mask:record.mask|(1<<i),values});edited[i]=false;last='';}catch{}finally{saving=false;update()}
    };
  }
  return {update,clear(){edited=[false,false];last='';update()}};
}
