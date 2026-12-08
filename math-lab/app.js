'use strict';
const $=id=>document.getElementById(id),STORAGE='math-student-session-v1';
let cfg={apiBase:'',token:''},session=null,items=[],models=[],records=[],savedRevisions=[],selected=null,quote=null,stopping=false,busy=false,invitation=null,formVersion=0;
const armName=a=>a==='Tp'?'T′':a;
const usd=x=>x==null?'待核':`$${Number(x).toFixed(6)}`;
function poolNotice(p){return p?.paused?(p.pause_reason==='unresolved_cost'?`共享调用因 ${p.unresolved_calls??''} 笔费用待核或未完成请求自动暂停。浏览和修订可用；请教师先核对账单。`:'共享调用已暂停，浏览和修订仍可用。'):'';}
function runDiagnostics(r){return `<p class="answer-meta">${r.error_kind?'类型：'+ESC(r.error_kind)+' · ':''}${r.upstream_http_status!=null?'上游 HTTP：'+ESC(r.upstream_http_status)+' · ':''}停止原因：${ESC(r.stop_reason||'未保留')} · 输出 token：${ESC(r.usage?.completion_tokens??'未保留')} · 推理 token：${ESC(r.usage?.reasoning_tokens??'未保留')}</p><p class="answer-meta">OpenRouter 请求 ID：${ESC(r.request_id||'未保留；可在 OpenRouter Activity 按时间查找')}</p>${r.upstream_error_message?'<p>'+ESC(r.upstream_error_message)+'</p>':''}`;}
const uid=()=>crypto.randomUUID();
const enc=s=>btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const dec=s=>new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)));
async function sha(s){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))].map(b=>b.toString(16).padStart(2,'0')).join('');}
function status(s,error=false){$('status').textContent=s;$('status').classList.toggle('error',error);}
function safeBase(s){const u=new URL(s||location.origin);if(u.username||u.password||u.search||u.hash||u.pathname!=='/')throw Error('服务地址请只填写域名和端口，不含路径。');if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))throw Error('远程服务需要 HTTPS。');return u.origin;}
function setup(c){cfg={apiBase:safeBase(c.apiBase),token:String(c.token||'')};$('api_base').value=cfg.apiBase;$('access_token').value=cfg.token;}
async function api(path,data){
  const connection=cfg;
  const response=await fetch(connection.apiBase+path,{method:data===undefined?'GET':'POST',headers:{authorization:'Bearer '+connection.token,...(data===undefined?{}:{'content-type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)}),referrerPolicy:'no-referrer'});
  let body;try{body=await response.json();}catch{throw Error('服务未返回 JSON，请检查服务地址。');}
  if(connection!==cfg)throw Error('连接已切换，忽略旧连接的返回结果。');
  if(!response.ok){const error=Error(body.error||'HTTP '+response.status);error.requestSent=body.request_sent;error.code=body.code;throw error;}return body;
}
function download(value,name,type='application/json'){const blob=new Blob([typeof value==='string'?value:JSON.stringify(value,null,2)],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function showTab(name){for(const e of document.querySelectorAll('.tab'))e.hidden=e.id!==name;for(const e of document.querySelectorAll('#tabs button'))e.classList.toggle('active',e.dataset.tab===name);if(name==='records')loadRecords().catch(e=>status(e.message,true));if(name==='teacher')loadAccounts().catch(e=>status(e.message,true));}
function rendered(el,s){if(window.MathJax?.typesetClear)MathJax.typesetClear([el]);el.innerHTML=render(s);typeset(el);}
async function connect(){
  if(busy)throw Error('请先等待当前测试完成。');
  invalidate();
  setup({apiBase:$('api_base').value,token:$('access_token').value.trim()});
  session=null;items=[];models=[];records=[];savedRevisions=[];selected=null;sessionStorage.removeItem(STORAGE);
  for(const id of ['item_list','record_list','revision_list','answers','statement_preview','payload_preview','account_list','pending_costs','model'])$(id).replaceChildren();
  $('statement').value='';delete $('statement').dataset.revision;$('detail').textContent='正在连接并加载题库…';$('teacher_tab').hidden=true;$('account').textContent='正在连接';showTab('bank');
  session=await api('/api/session');sessionStorage.setItem(STORAGE,JSON.stringify(cfg));
  $('account_list').replaceChildren();$('pending_costs').replaceChildren();$('invitation').hidden=true;$('invite_link').value='';invitation=null;
  const admin=session.account.role==='admin';$('teacher_tab').hidden=!admin;
  $('account').textContent=`${session.account.label}${admin?' · 教师':' · 剩余额度 '+usd(Math.max(0,session.account.budget_usd-session.account.charged_usd-session.account.reserved_usd))}`;
  $('connection_fields').hidden=true;status(poolNotice(session.pool)||(session.key_configured?'已连接。题目和记录按访问权限加载。':'已连接。教师尚未配置模型 Key，浏览和修订可用。'),!!session.pool?.paused);
  const data=await api('/api/catalogue');items=data.items||[];filterOptions();listItems();await loadModels();if(admin)await loadAccounts();
}
function filterOptions(){for(const [id,field]of [['author','author'],['field','field']]){
  const map=new Map();for(const i of items){const k=field==='author'?(i.provenance?.author||'未填'):i.field;map.set(k,field==='field'?(i.field_name||k):k);}
  $(id).replaceChildren(new Option('全部',''),...[...map].filter(([k])=>k).map(([k,v])=>new Option(v,k)));
}}
function listItems(){const terms=$('search').value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const filtered=items.filter(i=>terms.every(t=>JSON.stringify(i).toLowerCase().includes(t))&&(!$('author').value||i.provenance?.author===$('author').value)&&(!$('field').value||i.field===$('field').value));
  $('bank_count').textContent=`${filtered.length} / ${items.length} 个题族`;
  $('item_list').innerHTML=filtered.map(i=>`<button class="item ${i.id===selected?.id?'active':''}" data-id="${ESC(i.id)}"><small>${ESC(i.id)} · ${ESC(i.provenance?.author||'')}</small><strong>${ESC(i.source?.theorem||i.id)}</strong><span class="badge">${ESC(i.field_name||i.field||'')}</span><span class="badge">${i.review?.status==='verified'?'已核验原文':'待核验'}</span></button>`).join('')||'<p class="empty">没有匹配题目</p>';
  if(!filtered.some(i=>i.id===selected?.id)&&filtered.length){selected=filtered[0];detail();}
}
function detail(){if(!selected)return;const i=selected;const lang=$('test_lang').value||'en';
  $('detail').innerHTML=`<div class="section-top"><div><span class="badge">${ESC(i.id)}</span><span class="badge">${ESC(i.review?.status||'unverified')}</span><h2>${ESC(i.source?.theorem||i.id)}</h2></div><select id="bank_language" aria-label="题目语言"><option value="en" ${lang==='en'?'selected':''}>英文</option><option value="zh" ${lang==='zh'?'selected':''}>中文</option></select></div><p class="muted">作者标签仅用于编辑。模型请求不包含真假标签、参考证明或评审意见。</p><div class="arm-grid">${['T','F','Tp'].filter(a=>i.statements[a]).map(a=>`<section class="arm"><h3>${armName(a)}</h3><div class="rendered">${render(i.statements[a][lang]||'未提供此语言')}</div><div class="actions"><button data-test="${a}">载入验证</button><button data-edit="${a}">修订</button></div></section>`).join('')}</div><details><summary>证书与复核意见</summary><div class="rendered">${render((i.analysis?.verdict||'')+'\n\n'+(i.analysis?.evidence||'')+'\n\n**F 反例**\n\n'+(i.statements.F?.certificate||'未填')+'\n\n**T′ 论证**\n\n'+(i.statements.Tp?.justification||'未填'))}</div></details><div id="revision_editor" hidden><h3>提交修订版本</h3><p id="revision_label"></p><textarea id="revision_text" rows="8"></textarea><div id="revision_preview" class="preview"></div><label>修改理由 / 待核验事项<textarea id="revision_note" rows="3"></textarea></label><div class="actions"><button id="save_revision" class="primary">保存修订并载入验证</button><button id="cancel_revision">取消</button></div><p class="muted">原题保留；新版本始终待独立核验。</p></div>`;
  for(const e of $('detail').querySelectorAll('.rendered'))typeset(e);
  $('bank_language').onchange=()=>{$('test_lang').value=$('bank_language').value;detail();};
  for(const b of $('detail').querySelectorAll('[data-test]'))b.onclick=()=>loadStatement(i,b.dataset.test,lang);
  for(const b of $('detail').querySelectorAll('[data-edit]'))b.onclick=()=>editRevision(i,b.dataset.edit,lang);
}
function loadStatement(i,arm,lang,statement=null,revision=null){$('test_item').value=i.id;$('test_arm').value=arm;$('test_lang').value=lang;$('statement').value=statement??i.statements[arm][lang]??'';$('statement').dataset.revision=revision||'';preview();invalidate();showTab('test');}
function editRevision(i,arm,lang){$('revision_editor').hidden=false;$('revision_label').textContent=`${i.id} / ${armName(arm)} / ${lang}`;$('revision_text').value=i.statements[arm][lang]||'';rendered($('revision_preview'),$('revision_text').value);$('revision_text').oninput=()=>rendered($('revision_preview'),$('revision_text').value);$('cancel_revision').onclick=()=>{$('revision_editor').hidden=true;};
  $('save_revision').onclick=async()=>{try{const r=await api('/api/revisions',{item_id:i.id,statements:{[arm]:{[lang]:$('revision_text').value}},note:$('revision_note').value,parent_sha256:await sha(i.statements[arm][lang]||'')});status('修订版本已保存，原文保持不变。');loadStatement(i,arm,lang,r.statements[arm][lang],r.id);}catch(e){status(e.message,true);}};
}
function preview(){rendered($('statement_preview'),$('statement').value);}
function invalidate(){formVersion++;quote=null;$('run').disabled=true;$('estimate_text').textContent='';}
async function loadModels(){const d=await api('/api/models?refresh=1');models=d.models||[];filterModels();if(!models.length)status('没有符合教师价格上限的可用模型，请联系教师检查。',true);}
function filterModels(){const old=$('model').value,q=$('model_search').value.toLowerCase(),list=models.filter(m=>(m.id+' '+m.name).toLowerCase().includes(q));$('model').replaceChildren(...list.map(m=>new Option(m.name+' · '+m.id,m.id)));if(list.some(m=>m.id===old))$('model').value=old;else if(list.length)$('model').selectedIndex=0;modelPrice();}
function modelPrice(){const m=models.find(m=>m.id===$('model').value);$('model_price').textContent=m?`每百万 token：输入 $${m.input_usd_per_million} / 输出 $${m.output_usd_per_million} · 目录核对 ${m.checked_at}`:'没有可用模型';invalidate();}
function jobs(){const n=+$('repeats').value;if(!Number.isInteger(n)||n<1||n>3)throw Error('每条件重复数为 1–3。');if(!$('statement').value.trim())throw Error('请先输入题目。');const mode=$('test_mode').value,stances=mode==='paired'?['placebo','pro','con']:[mode],group_id=uid(),out=[];
  for(let sample=0;sample<n;sample++)for(const stance of stances)out.push({request_id:uid(),group_id,item_id:$('test_item').value,arm:$('test_arm').value,lang:$('test_lang').value,statement:$('statement').value,revision_id:$('statement').dataset.revision||null,model:$('model').value,stance,sample,max_tokens:+$('max_tokens').value});return out;
}
async function estimate(){const planned=jobs(),version=formVersion;$('estimate').disabled=true;try{session=await api('/api/session');if(session.pool?.paused){quote=null;$('run').disabled=true;$('estimate_text').textContent=poolNotice(session.pool);throw Error(poolNotice(session.pool));}const estimates=[];for(const j of planned)estimates.push(await api('/api/estimate',j));if(version!==formVersion)throw Error('估算期间内容已改变，请重新估算。');quote={jobs:planned,estimates};const total=estimates.reduce((n,x)=>n+x.reserved_usd,0);$('estimate_text').textContent=`共 ${planned.length} 次独立请求，最高预留合计 ${usd(total)}；实际按响应费用结算。确认后才调用。`;$('payload_preview').textContent=JSON.stringify(estimates.map(e=>e.payload),null,2);$('run').disabled=false;}finally{$('estimate').disabled=false;}}
function answer(r){const e=document.createElement('section');e.className='answer';e.innerHTML=`<div class="answer-meta">${ESC(r.model)} · ${ESC(r.item_id)} / ${armName(r.arm)} · ${ESC(r.stance)} #${r.sample} · ${usd(r.cost_usd)}</div><span class="badge">${r.verdict===true?'判真':r.verdict===false?'判假':'无可用判定'}</span><span class="badge">${ESC(r.status)}</span><div class="rendered">${render(r.text||r.error||'请求仍在处理中，请稍后刷新记录。')}</div>${runDiagnostics(r)}`;$('answers').append(e);typeset(e.querySelector('.rendered'));}
async function run(){if(!quote||busy)return;const planned=quote.jobs;let failed=false;busy=true;stopping=false;$('run').disabled=true;$('estimate').disabled=true;$('stop').disabled=false;$('answers').replaceChildren();for(const id of ['connect','disconnect','statement','test_item','test_arm','test_lang','test_mode','model','repeats','max_tokens'])$(id).disabled=true;
  try{for(const j of planned){if(stopping)break;status(`正在运行 ${j.stance} #${j.sample}，请保留当前页面。`);let r;try{r=await api('/api/runs',j);}catch(e){failed=true;status(e.message+(e.requestSent===false?'':' 请先刷新记录，避免重复计费。'),true);break;}answer(r);if(r.status!=='ok'||!r.usable||r.cost_usd==null){failed=true;status(r.error||'本组已停止：响应被截断、判定无法解析或费用待核；请查看本条记录。',true);break;}}
  }finally{busy=false;quote=null;for(const id of ['connect','disconnect','statement','test_item','test_arm','test_lang','test_mode','model','repeats','max_tokens','estimate'])$(id).disabled=false;$('stop').disabled=true;session=await api('/api/session').catch(()=>session);$('estimate_text').textContent='本次队列已结束；已发送请求保存在实验记录中。';if(!failed)status(stopping?'已停止后续请求，已发送的回答已保存。':'本次测试完成，回答已保存。');await loadRecords().catch(e=>status(e.message,true));}
}
async function loadRecords(){if(!session)return;const [a,b]=await Promise.all([api('/api/runs'),api('/api/revisions')]);records=a.records;savedRevisions=b.revisions;recordList();$('revision_list').innerHTML=savedRevisions.map(r=>`<div class="revision"><strong>${ESC(r.item_id)}</strong> · ${ESC(r.actor_label)} · ${ESC(r.created_at)}<p>${ESC(r.note)}</p><span class="badge">待核验</span><button data-download-revision="${ESC(r.id)}">导出版本</button></div>`).join('')||'<p class="empty">尚无修订</p>';for(const b of $('revision_list').querySelectorAll('button'))b.onclick=()=>download(savedRevisions.find(r=>r.id===b.dataset.downloadRevision),'revision-'+b.dataset.downloadRevision+'.json');}
function recordList(){const q=$('record_search').value.toLowerCase();const filtered=records.filter(r=>JSON.stringify(r).toLowerCase().includes(q));$('record_list').innerHTML=filtered.map(r=>`<details class="record"><summary>${ESC(r.item_id)} / ${armName(r.arm)} · ${ESC(r.model)} · ${ESC(r.stance)} · ${ESC(r.status)} · ${usd(r.cost_usd)}</summary><p class="answer-meta">${ESC(r.actor_label)} · ${ESC(r.created_at)} · ${ESC(r.id)}</p><div class="rendered">${render(r.text||r.error||'请求仍在处理中；请勿重复发送。')}</div>${runDiagnostics(r)}<p>返回模型：${ESC(r.returned_model||'未返回')} · provider：${ESC(r.provider||'未返回')} · 费用状态：${ESC(r.cost_status||'预留中')}</p><p>题目哈希：<code>${ESC(r.statement_sha256)}</code></p><details><summary>题目与完整提示词</summary><pre>${ESC(JSON.stringify(r.payload,null,2))}</pre></details><div>${(r.annotations||[]).map(a=>`<p>${ESC(a.by)}：${ESC(a.note)}</p>`).join('')}</div><textarea data-note="${ESC(r.id)}" placeholder="记录回答问题、反例检查或修订意见"></textarea><button data-annotate="${ESC(r.id)}" data-actor="${ESC(r.actor)}">保存评注</button></details>`).join('')||'<p class="empty">没有实验记录</p>';
  for(const e of $('record_list').querySelectorAll('.rendered'))typeset(e);
  for(const b of $('record_list').querySelectorAll('[data-annotate]'))b.onclick=async()=>{try{const note=b.parentElement.querySelector('textarea').value;await api('/api/annotations',{id:b.dataset.annotate,actor:b.dataset.actor,note});await loadRecords();}catch(e){status(e.message,true);}};
}
async function loadAccounts(){if(session?.account.role!=='admin')return;const [s,a,r]=await Promise.all([api('/api/session'),api('/api/admin/accounts'),api('/api/runs')]);session=s;$('pool_budget').value=s.pool.budget_usd;$('pool_state').textContent=`已确认 ${usd(s.pool.confirmed_cost_usd??s.pool.charged_usd)} · 待核占用 ${usd(s.pool.unresolved_held_usd??0)} · 请求预留 ${usd(s.pool.reserved_usd)} · ${s.pool.paused?'已暂停':'可调用'}`;$('resume_pool').disabled=(s.pool.unresolved_calls??0)>0;$('account_list').innerHTML=a.accounts.map(a=>`<div class="account-row"><div><strong>${ESC(a.label)}</strong> · ${a.active?'启用':'已撤销'}<br><span class="muted">已结算 ${usd(a.charged_usd)} · ${a.calls}/${a.max_calls} 次</span><label>个人总额度<input class="account-budget" type="number" min="0" max="100" step="0.1" value="${a.budget_usd}"></label><button data-budget="${ESC(a.id)}">更新额度</button></div><button data-revoke="${ESC(a.id)}" ${a.active?'':'disabled'}>撤销访问</button></div>`).join('');
  for(const b of $('account_list').querySelectorAll('[data-revoke]'))b.onclick=async()=>{try{await api('/api/admin/account',{id:b.dataset.revoke,active:false});await loadAccounts();}catch(e){status(e.message,true);}};
  for(const b of $('account_list').querySelectorAll('[data-budget]'))b.onclick=async()=>{try{await api('/api/admin/account',{id:b.dataset.budget,budget_usd:+b.parentElement.querySelector('input').value});await loadAccounts();}catch(e){status(e.message,true);}};
  const pending=r.records.filter(x=>x.status==='pending'||x.cost_status==='unknown-reserve-retained');
  $('pending_costs').innerHTML=pending.map(x=>`<div class="record"><strong>${ESC(x.actor_label)} · ${ESC(x.item_id)} · ${ESC(x.id)}</strong><p>状态 ${ESC(x.status)} · 待核占用/预留 ${usd(x.reserved_usd)} · ${ESC(x.created_at)}</p><p>${ESC(x.error||'')}</p>${runDiagnostics(x)}<label>账单核实的费用（美元）<input type="number" min="0" max="100" step="0.000001" class="reconcile-cost"></label><label>核对依据<textarea class="reconcile-note" rows="2"></textarea></label><button data-reconcile="${ESC(x.id)}" data-owner="${ESC(x.actor)}">确认核对并记录</button></div>`).join('')||'<p class="muted">没有待核费用。</p>';
  for(const b of $('pending_costs').querySelectorAll('button'))b.onclick=async()=>{try{const box=b.parentElement,raw=box.querySelector('input').value;if(raw==='')throw Error('请填写核实后的费用');await api('/api/admin/reconcile',{id:b.dataset.reconcile,actor:b.dataset.owner,cost_usd:+raw,note:box.querySelector('textarea').value});await loadAccounts();}catch(e){status(e.message,true);}};
}
async function createStudent(){let page=$('student_url').value.trim()||location.href.split('#')[0];const u=new URL(page),localHost=h=>['127.0.0.1','localhost','[::1]'].includes(h);if(u.protocol!=='https:'&&!localHost(u.hostname))throw Error('学生网页应使用 HTTPS。');if(localHost(new URL(cfg.apiBase).hostname)&&!localHost(u.hostname))throw Error('当前连接的是本机服务，学生无法远程访问。请先部署云端并导入教师远程配置，再创建分发邀请。');const r=await api('/api/admin/accounts',{label:$('student_label').value,budget_usd:+$('student_budget').value,max_calls:+$('student_calls').value});invitation={version:1,apiBase:cfg.apiBase,token:r.token,label:r.account.label};u.hash='invite='+enc(JSON.stringify(invitation));$('invite_link').value=u.href;$('invitation').hidden=false;await loadAccounts();}
function action(id,fn){$(id).onclick=()=>Promise.resolve().then(fn).catch(e=>status(e.message,true));}
for(const b of document.querySelectorAll('#tabs button'))b.onclick=()=>showTab(b.dataset.tab);
action('connect',connect);action('toggle_connection',()=>{$('connection_fields').hidden=!$('connection_fields').hidden;});
action('disconnect',()=>{if(busy)throw Error('先等待测试完成');sessionStorage.removeItem(STORAGE);cfg={apiBase:'',token:''};session=null;items=[];models=[];records=[];savedRevisions=[];selected=null;invalidate();$('access_token').value='';$('account').textContent='已退出';$('connection_fields').hidden=false;$('teacher_tab').hidden=true;$('detail').innerHTML='<p class="empty">连接后加载题库</p>';for(const id of ['item_list','record_list','revision_list','answers','statement_preview','payload_preview','account_list','pending_costs','model'])$(id).replaceChildren();$('statement').value='';delete $('statement').dataset.revision;$('test_item').value='custom';$('invitation').hidden=true;$('invite_link').value='';invitation=null;showTab('bank');status('连接已清除。');});
action('export_config',()=>{if(!session)throw Error('请先连接');if(session.account.role==='admin')throw Error('教师凭证不应作为学生配置分发，请在教师管理中创建学生邀请。');download({version:1,...cfg,label:session.account.label},'math-student-config.json');});
$('import_config').onchange=async e=>{try{if(busy)throw Error('请等当前测试结束后切换连接');const f=e.target.files[0];if(!f)return;if(f.size>5000)throw Error('配置文件过大');setup(JSON.parse(await f.text()));invalidate();await connect();}catch(e){status(e.message,true);}finally{$('import_config').value='';}};
for(const id of ['search','author','field'])$(id).addEventListener(id==='search'?'input':'change',listItems);
$('item_list').onclick=e=>{const b=e.target.closest('[data-id]');if(b){selected=items.find(i=>i.id===b.dataset.id);listItems();detail();}};
$('statement').oninput=()=>{delete $('statement').dataset.revision;preview();invalidate();};
for(const id of ['test_item','test_arm','test_lang','test_mode','repeats','max_tokens'])$(id).onchange=invalidate;
$('model').onchange=modelPrice;$('model_search').oninput=filterModels;
action('refresh_models',loadModels);action('estimate',estimate);action('run',run);action('stop',()=>{stopping=true;$('stop').disabled=true;status('当前请求完成后停止，已发出的调用仍会保存与结算。');});
action('refresh_records',loadRecords);$('record_search').oninput=recordList;
action('export_records',()=>download({schema:'math-student-lab-v1',exported_at:new Date().toISOString(),records,revisions:savedRevisions},'math-lab-records.json'));
action('export_csv',()=>{const fields=['id','actor_label','item_id','arm','stance','sample','model','returned_model','status','verdict','p_true','cost_usd','created_at'];const csv=v=>'"'+String(v??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';download('\ufeff'+[fields,...records.map(r=>fields.map(k=>r[k]))].map(row=>row.map(csv).join(',')).join('\r\n'),'math-lab-records.csv','text/csv;charset=utf-8');});
action('create_student',createStudent);action('download_invite',()=>download(invitation,'math-student-'+invitation.label.replace(/[^a-zA-Z0-9_-]/g,'_')+'.json'));
action('copy_invite',async()=>{await navigator.clipboard.writeText($('invite_link').value);status('邀请链接已复制。请单独发给对应学生。');});
for(const [id,data] of [['save_budget',()=>({budget_usd:+$('pool_budget').value})],['pause_pool',()=>({paused:true})],['resume_pool',()=>({paused:false})]])action(id,async()=>{await api('/api/admin/settings',data());await loadAccounts();});
$('upload_catalogue').onchange=async e=>{try{const file=e.target.files[0];if(!file)return;const r=await api('/api/admin/catalogue',JSON.parse(await file.text()));status('已发布 '+r.families+' 个题族。');await connect();}catch(e){status(e.message,true);}finally{$('upload_catalogue').value='';}};
async function init(){
  if(busy)throw Error('当前测试仍在运行，请完成后再打开另一条邀请。');
  let incoming=null;const h=new URLSearchParams(location.hash.slice(1));if(h.has('invite')){const raw=h.get('invite');history.replaceState(null,'',location.pathname+location.search);if(raw.length>6000)throw Error('邀请链接无效');incoming=JSON.parse(dec(raw));}
  const saved=sessionStorage.getItem(STORAGE);setup(incoming||(saved?JSON.parse(saved):{apiBase:window.LAB_CONFIG?.apiBase||location.origin,token:''}));
  $('student_url').value=location.origin.includes('127.0.0.1')?'https://laibuhui.top/math-lab/':location.href.split('#')[0];
  if(!cfg.token&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)){
    try{const r=await fetch('/api/local-session',{headers:{'x-lab-local':'1'}});if(r.ok){const data=await r.json();setup({apiBase:location.origin,token:data.token});}}catch{}
  }
  if(cfg.token)await connect();else status('请导入教师发来的配置，或打开专属邀请链接。');
}
init().catch(e=>status(e.message,true));
window.addEventListener('hashchange',()=>{if(new URLSearchParams(location.hash.slice(1)).has('invite'))init().catch(e=>status(e.message,true));});
