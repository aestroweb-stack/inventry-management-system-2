/* Native numeric inputs: replace a default zero on first typed digit, without altering stored values on focus. */
(()=>{'use strict';
 const armed=new WeakSet();
 function numeric(el){return el instanceof HTMLInputElement&&!el.disabled&&!el.readOnly&&(el.type==='number'||['numeric','decimal'].includes(el.inputMode))&&/^(?:0+(?:\.0+)?)$/.test(el.value)}
 document.addEventListener('focusin',e=>{if(numeric(e.target))armed.add(e.target)},true);
 document.addEventListener('focusout',e=>armed.delete(e.target),true);
 document.addEventListener('beforeinput',e=>{const el=e.target;if(!armed.has(el)||!numeric(el))return;if(e.isComposing)return;if(e.inputType==='insertText'&&/^[0-9]+$/.test(e.data||'')){el.value='';armed.delete(el)}else if(e.inputType?.startsWith('delete')||e.inputType==='insertText')armed.delete(el)},true);
 document.addEventListener('paste',e=>{const el=e.target;if(armed.has(el)&&numeric(el)&&/^\d+(?:\.\d+)?$/.test(e.clipboardData?.getData('text')?.trim()||'')){el.value='';armed.delete(el)}},true);
 document.addEventListener('input',e=>armed.delete(e.target),true);
})();
