/* R44: readable native date controls and accessible compact actions. No data mutation. */
const r44Months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function r44DisplayDate(value,empty='Select date'){
  const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value||''));
  return match&&r44Months[Number(match[2])-1] ? `${match[3]} ${r44Months[Number(match[2])-1]} ${match[1]}` : empty;
}
function r44DateControls(root){
  for(const input of root.querySelectorAll('input[type=date]')){
    if(input.closest('.r44-date-control')) continue;
    const wrap=document.createElement('span');wrap.className='r44-date-control';
    const display=document.createElement('span');display.className='r44-date-display';display.setAttribute('aria-hidden','true');
    const text=document.createElement('span');
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('width','18');icon.setAttribute('height','18');icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');icon.setAttribute('stroke-width','1.7');
    const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm2-3v6m10-6v6M3 10h18');path.setAttribute('stroke-linecap','round');icon.append(path);
    display.append(text,icon);input.before(wrap);wrap.append(input,display);
    const placeholder=input.name==='from'||input.name==='to'?'Any date':'Select date';
    const update=()=>{text.textContent=r44DisplayDate(input.value,placeholder);wrap.classList.toggle('r44-date-empty',!input.value)};
    input.addEventListener('input',update);input.addEventListener('change',update);update();
    // Preserve the actual native input, validation, FormData and platform picker.
    // Clicking anywhere on a control opens the picker where supported.
    input.addEventListener('click',()=>{if(typeof input.showPicker==='function'&&!input.disabled&&!input.readOnly){try{input.showPicker()}catch{}}});
  }
}
const r44PreviousButton=r42Btn;
r42Btn=function(label,action,kind='view',disabled=false){
  const html=r44PreviousButton(label,action,kind,disabled);
  if(!['View','Edit','Delete','Invoice'].includes(label))return html;
  return html.replace('<button ','<button aria-label="'+esc(label)+'" title="'+esc(label)+'" ').replace('r42-action ','r42-action r44-icon-action ');
};
const r44PreviousRender=render;
render=function(){r44PreviousRender();r44DateControls(document.getElementById('app'));};
const r44PreviousModal=modal;
modal=function(title,sub,body,fn){r44PreviousModal(title,sub,body,fn);r44DateControls(document.getElementById('overlay'));};
