
// ========== 状态 ==========
var authToken=localStorage.getItem('auth_token')||null;
var currentUser=JSON.parse(localStorage.getItem('current_user')||'null');
var currentPage='home';
var API_BASE='/api/chat/stream';
var carouselIdx=0,carTimer=null;

// ========== 页面切换 ==========
function showPage(pg){
document.querySelectorAll('.page').forEach(function(p){p.classList.remove('show')});
var el=document.getElementById('page'+pg.charAt(0).toUpperCase()+pg.slice(1));
if(el)el.classList.add('show');
document.querySelectorAll('.nav-item').forEach(function(n){n.classList.toggle('active',n.dataset.page===pg)});
currentPage=pg;
if(pg!=='awards')stopCar();
// ★ 奖项展示页：滚动条放在界面最右边；其他页面固定
var mw=document.querySelector('.main-wrap');
if(pg==='awards'){
document.body.style.overflow='auto';
document.documentElement.style.overflow='auto';
if(mw)mw.style.overflow='visible';
if(typeof initAwardsPage==='function')initAwardsPage();
}else{
document.body.style.overflow='hidden';
document.documentElement.style.overflow='hidden';
if(mw)mw.style.overflow='hidden';
}
// ★ 切换到问答页面时，加载对话列表（注意 recommend→rec 映射）
    var convTypes=['info','guide','rec','awards'];
    var convType=convTypes.indexOf(pg)>=0?pg:(pg==='recommend'?'rec':null);
    if(convType&&authToken){loadConvList(convType)}
}

function fillQA(pid,txt){
var el=document.getElementById(pid+'Input');if(el){el.value=txt;el.focus()}
}

// ========== 认证 ==========
function showAuthErr(msg){var e=document.getElementById('authError');e.textContent=msg;e.classList.add('show')}
function hideAuthErr(){document.getElementById('authError').classList.remove('show')}
document.querySelectorAll('.auth-tab').forEach(function(t){
t.addEventListener('click',function(){
document.querySelectorAll('.auth-tab').forEach(function(x){x.classList.remove('active')});
t.classList.add('active');
document.getElementById('loginForm').style.display=t.dataset.tab==='login'?'':'none';
document.getElementById('registerForm').style.display=t.dataset.tab==='login'?'none':'';
hideAuthErr();
});
});

async function handleLogin(ev){ev.preventDefault();hideAuthErr();var u=document.getElementById('loginUsername').value.trim(),p=document.getElementById('loginPassword').value;if(!u||!p)return showAuthErr('请输入用户名和密码'),false;
try{var b=document.getElementById('loginBtn');b.disabled=true;b.textContent='登录中...';var r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:u,password:p})});var j=await r.json();
if(j.code===0){authToken=j.data.token;currentUser={username:j.data.username,nickname:j.data.nickname};localStorage.setItem('auth_token',authToken);localStorage.setItem('current_user',JSON.stringify(currentUser));showMain()}else showAuthErr(j.msg||'登录失败')}catch(e){showAuthErr('网络错误')}
document.getElementById('loginBtn').disabled=false;document.getElementById('loginBtn').textContent='登 录';return false
}

async function handleRegister(ev){ev.preventDefault();hideAuthErr();var u=document.getElementById('regUsername').value.trim(),n=document.getElementById('regNickname').value.trim(),p=document.getElementById('regPassword').value,p2=document.getElementById('regPassword2').value;if(p!==p2)return showAuthErr('两次密码不一致'),false;if(p.length<6)return showAuthErr('密码至少6位'),false;
try{var b=document.getElementById('regBtn');b.disabled=true;b.textContent='注册中...';var r=await fetch('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:u,password:p,nickname:n})});var j=await r.json();
if(j.code===0){document.querySelector('[data-tab="login"]').click();document.getElementById('loginUsername').value=u;showAuthErr('注册成功！请登录');document.getElementById('authError').style.background='#ecfdf5';document.getElementById('authError').style.color='#065f46';document.getElementById('authError').style.borderColor='#a7f3d0'}else showAuthErr(j.msg||'注册失败')}catch(e){showAuthErr('网络错误')}
document.getElementById('regBtn').disabled=false;document.getElementById('regBtn').textContent='注 册';return false
}

async function doLogout(){try{await fetch('/api/auth/logout',{method:'POST',headers:{'Authorization':'Bearer '+authToken}})}catch(e){}
authToken=null;currentUser=null;localStorage.removeItem('auth_token');localStorage.removeItem('current_user');
document.getElementById('authScreen').classList.add('show');document.getElementById('mainWrap').style.display='none'
}

function showMain(){document.getElementById('authScreen').classList.remove('show');document.getElementById('mainWrap').style.display='block';document.getElementById('navAvatar').textContent=(currentUser&&currentUser.username?currentUser.username:'U')[0].toUpperCase();loadHomeData()}

function showAuth(){document.getElementById('mainWrap').style.display='none';document.getElementById('authScreen').classList.add('show')}

function authFetch(url,o){o=o||{};o.headers=o.headers||{};if(authToken)o.headers['Authorization']='Bearer '+authToken;if(o.body&&typeof o.body==='string'&&!o.headers['Content-Type'])o.headers['Content-Type']='application/json';return fetch(url,o).then(function(r){if(r.status===401){doLogout();throw new Error('\u672a\u6388\u6743')}return r})}

function showToast(m,tp){var t=document.getElementById('toast');t.textContent=m;t.className='toast '+(tp||'success')+(t.classList.contains('show')?'':' show');clearTimeout(t._t);t._t=setTimeout(function(){t.classList.remove('show')},2500)}

// ========== 初始化认证状态 ==========
(async function(){
if(!authToken){showAuth();return;}
try{var r=await fetch('/api/auth/me',{headers:{'Authorization':'Bearer '+authToken}});
if(r.status===401){authToken=null;currentUser=null;localStorage.removeItem('auth_token');localStorage.removeItem('current_user');showAuth();return;}
var j=await r.json();if(j.code===0&&j.data){currentUser=j.data;localStorage.setItem('current_user',JSON.stringify(currentUser));showMain()}else showAuth()
}catch(e){showAuth()}
})();

// ========== 工具函数 ==========
function escHTML(t){var d=document.createElement('div');d.textContent=t;return d.innerHTML.replace(/\n/g,'<br>')}
/**
 * 渲染 Bot 回复消息：支持 Markdown 图片、表格、换行等
 * 安全转义 HTML 后，再渲染特定格式
 */
function renderMsg(t){
if(!t)return '';
var d=document.createElement('div');
d.textContent=t;
var h=d.innerHTML;
// 换行
h=h.replace(/\n/g,'<br>');
// ★ 不再做 Markdown 样式转换，保留 API 原始格式
// 只做：换行 + 图片 + 表格（纯文本管道无法阅读）
// ★ 图片：![alt](url) → <img>（加载失败显示可点击链接）
function mkImg(alt,url){
var u=escHTML(url),a=escHTML(alt||'图片');
return `<div style="margin:8px 0"><img src="${u}" alt="${a}" style="max-width:100%;border-radius:10px;display:block;" onerror="this.outerHTML='<a href=\\''+u+\\' target=_blank style=color:#256EFF;text-decoration:underline;font-size:13px;'>📷 '+a+'</a>'"></div>`;
}
h=h.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s\)]+)\)/gi,function(m,alt,url){return mkImg(alt,url)});
// 兼容：|!图片描述](url)
h=h.replace(/\|\!([^\]]*)\]\((https?:\/\/[^\s\)]+)\)/gi,function(m,alt,url){return mkImg(alt,url)});
// ★ 智能表格渲染：自动拆分"分类标题行"为独立段落，其余按内容分组为多个小表格
h=h.replace(/((?:\|.+\|<br>)+)/g,function(tableStr){
var rows=tableStr.trim().split('<br>');
// 1. 过滤分隔行 |---|---|
var dataRows=rows.filter(function(r){return!/^[\s\|:\-]+$/.test(r.trim())});
// 2. 过滤空行
dataRows=dataRows.filter(function(r){
var cells=r.split('|').filter(function(c){return c.trim()!==''});
return cells.length>0;
});
if(dataRows.length<1)return tableStr;

// 3. 判断每行类型
//    单列标题行 = 只有第1个单元格有内容，且该行至少有3列（| 标题 | 空 | 空 |）
//    关键在于：rawCells.length>=4 确保至少有3个管道符 → 多列表格中的单列行
var rowTypes=[];
var maxCols=0;
for(var ri=0;ri<dataRows.length;ri++){
var cells=dataRows[ri].split('|').filter(function(c){return c.trim()!==''});
if(cells.length>maxCols)maxCols=cells.length;
var rawCells=dataRows[ri].split('|');
var nonEmpty=0,firstNonEmpty=-1;
for(var ci=0;ci<rawCells.length;ci++){
if(rawCells[ci].trim()!==''){nonEmpty++;if(firstNonEmpty<0)firstNonEmpty=ci}
}
// 分类行判定：只有1个非空单元格 + 至少有3列（rawCells>=4）+ 内容在靠前位置
// 避免把 "| 备注 |"（2列）误判为分类行
var isCat=(nonEmpty===1&&rawCells.length>=4&&firstNonEmpty<=1);
rowTypes.push(isCat?'category':'data');
}

// 4. 分组：遇到分类行就切分表格
var html='';
var currentTable=[];
function flushTable(){
if(currentTable.length<=0)return;
// 计算最大列数
var lc=0;
for(var t=0;t<currentTable.length;t++){
var cc=currentTable[t].split('|').filter(function(c){return c.trim()!==''}).length;
if(cc>lc)lc=cc;
}
if(lc<1)return;

html+='<div style="overflow-x:auto;margin:10px 0;border:1px solid #e2e8f0;border-radius:8px;">';
// ★ 固定布局：等宽分配
html+='<table style="width:100%;border-collapse:collapse;font-size:13px;line-height:1.65;table-layout:auto;">';

for(var t=0;t<currentTable.length;t++){
var isH=t===0;
var cells=currentTable[t].split('|').filter(function(c){return c.trim()!==''});
var isAlt=t>0&&t%2===0;
html+='<tr'+(isAlt?' style="background:#f9fafb"':'')+'>';
for(var ci=0;ci<cells.length;ci++){
var ct=cells[ci].trim();
if(isH){
html+='<th style="padding:9px 12px;text-align:center;background:#f1f5f9;color:#374151;border:1px solid #e2e8f0;font-weight:600;white-space:nowrap;font-size:13px;">'+ct+'</th>';
}else{
html+='<td style="padding:9px 12px;border:1px solid #f1f5f9;color:#334155;vertical-align:top;word-break:break-word;overflow-wrap:break-word;">'+ct+'</td>';
}
}
for(var ci=cells.length;ci<lc;ci++){
html+=(isH?'<th style="padding:9px 12px;background:#f1f5f9;border:1px solid #e2e8f0;"></th>':'<td style="padding:9px 12px;border:1px solid #f1f5f9;"></td>');
}
html+='</tr>';
}
html+='</table></div>';
currentTable=[];
}

for(var ri=0;ri<dataRows.length;ri++){
if(rowTypes[ri]==='category'){
flushTable();
var catCells=dataRows[ri].split('|').filter(function(c){return c.trim()!==''});
var catText=catCells[0].trim();
html+='<div style="margin:14px 0 6px;padding:5px 12px;background:#f8fafc;border-left:3px solid #6366f1;border-radius:4px;font-size:13.5px;font-weight:600;color:#374151;">'+catText+'</div>';
}else{
currentTable.push(dataRows[ri]);
}
}
flushTable();
return html;
});
return h;
}

function extractText(obj){
if(!obj||typeof obj!=='object')return '';
if(typeof obj.content==='string'&&obj.content.trim())return obj.content.trim();
if(obj.delta){
if(typeof obj.delta==='string')return obj.delta.trim();
if(obj.delta.content&&typeof obj.delta.content==='string'&&obj.delta.content.trim())return obj.delta.content.trim();
}
if(Array.isArray(obj.content)){var t='';for(var i=0;i<obj.content.length;i++){if(typeof obj.content[i]==='string')t+=obj.content[i];else if(obj.content[i]&&obj.content[i].type==='text'&&obj.content[i].text)t+=obj.content[i].text}if(t.trim())return t.trim()}
return '';
}

// ========== 首页数据 ==========
async function loadHomeData(){
try{
var sr=await fetch('/api/showcase/stats'),ar=await fetch('/api/showcase');
var s=(await sr.json()).data||{},ad=(await ar.json()).data||{};
var recs=ad.records||[];
document.getElementById('statAwards').textContent=s.totalAwards||'1200+';
document.getElementById('statCompets').textContent=s.competitionCount||'10万+';
document.getElementById('statHighLevel').textContent=((s.levelStats||{})['一等奖']||0)+((s.levelStats||{})['特等奖']||0)||'98%';
initCar(recs.filter(function(r){return r.certificate}).map(function(r){return{name:r.competitionName,award:r.awardName,org:'河北民族师范学院',date:r.date,cert:r.certificate}}));
if(s.highestWinRateComp){
document.getElementById('honorTopRateComp').textContent=s.highestWinRateComp;
document.getElementById('honorTopComp').textContent=(s.topCompetition||'-')+' ('+(s.topCount||0)+')';
}
loadAwardData();
}catch(e){console.error('[\u9996\u9875]\u52a0\u8f7d\u5931\u8d25',e)}
}

// ========== 轮播 - 三项一轮 ==========
function escJS(s){return (s||'').replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/"/g,'\\"').replace(/\n/g,'\\n')}
function initCar(slides){
var track=document.getElementById('carouselTrack'),dots=document.getElementById('carouselDots');
track.innerHTML='';dots.innerHTML='';
if(!slides.length){track.innerHTML='<div style="padding:40px;text-align:center;color:var(--gray-text)">暂无证书图片</div>';return}
// 每3个分一组
var groups=[],groupSize=3;
for(var i=0;i<slides.length;i+=groupSize){groups.push(slides.slice(i,i+groupSize))}
// 生成轮播slide
for(var g=0;g<groups.length;g++){
var sl=document.createElement('div');sl.className='car-slide';
var html='';
for(var k=0;k<groups[g].length;k++){
var s=groups[g][k];
html+=`<div class="cert-card" onclick="openCertViewer({name:'${escJS(s.name)}',competitionName:'${escJS(s.name)}',awardName:'${escJS(s.awardName)}',certificate:'${escJS(s.cert)}',date:'${escJS(s.date||'')}'})">`+
'<img src="'+escHTML(s.cert)+'" class="cert-img" alt="'+escHTML(s.name)+'">'+
'<div class="cert-info"><h4 title="'+escHTML(s.name)+'">'+escHTML(s.name)+'</h4>'+
'<p>'+(s.org||'')+(s.date?' · '+s.date:'')+'</p>'+
'<span class="cert-badge">'+escHTML(s.award)+'</span></div></div>'
}
sl.innerHTML=html;
track.appendChild(sl);
var dt=document.createElement('button');dt.className='car-dot'+(g===0?' active':'');dt.onclick=function(idx){return function(){goToSlide(idx)}}(g);dots.appendChild(dt)
}
if(groups.length>1)startCar()
}
function goToSlide(i){carouselIdx=i;document.getElementById('carouselTrack').style.transform='translateX(-'+(i*100)+'%)';var ds=document.querySelectorAll('.car-dot');for(var j=0;j<ds.length;j++)ds[j].classList.toggle('active',j===i);stopCar();startCar()}
function moveCar(dir){var nxt=(carouselIdx+dir+document.getElementById('carouselTrack').children.length)%document.getElementById('carouselTrack').children.length;goToSlide(nxt)}
function startCar(){stopCar();carTimer=setInterval(function(){moveCar(1)},3000)}
function stopCar(){if(carTimer){clearInterval(carTimer);carTimer=null}}

// ========== 问答发送（统一） ==========
/** 提取文件文本内容（支持 .docx/.doc/txt/md/csv 等） */
async function extractFileText(file){
var ext=file.name.split('.').pop().toLowerCase();
if(['txt','md','csv','json','log','xml','html'].indexOf(ext)>=0){
return await new Promise(function(resolve){var r=new FileReader();r.onload=function(e){resolve(e.target.result.substring(0,32000))};r.readAsText(file,'UTF-8')})}
if(ext==='docx'||ext==='doc'){
try{
var ab=await file.arrayBuffer();
var result=await mammoth.extractRawText({arrayBuffer:ab});
var txt=result.value.trim().substring(0,32000);
console.log('[Docx] 提取文本:', txt.length, '字符');
return txt;
}catch(e){console.error('[Docx] 解析失败:',e);return '[文档解析失败，无法读取 '+file.name+'。请将内容复制粘贴到输入框中发送。]'}
}
return null;
}

/** 文件选择时显示预览标签 */
function showFilePreview(pType){
var fi=document.getElementById(pType+'FileInput');
var fp=document.getElementById(pType+'FilePreview');
if(!fi||!fp)return;
if(fi.files&&fi.files[0]){
var f=fi.files[0];
var ext=f.name.split('.').pop().toLowerCase();
var icon='📄';
if(['png','jpg','jpeg','gif','webp','bmp'].indexOf(ext)>=0)icon='🖼️';
else if(['doc','docx'].indexOf(ext)>=0)icon='📝';
else if(['pdf'].indexOf(ext)>=0)icon='📕';
else if(['xls','xlsx'].indexOf(ext)>=0)icon='📊';
var size=(f.size/1024).toFixed(1)+'KB';
fp.style.display='flex';
fp.innerHTML=icon+' <span class="fp-name" title="'+escHTML(f.name)+'">'+escHTML(f.name)+' ('+size+')</span><span class="fp-close" onclick="clearFile(\''+pType+'\')">✕</span>';
console.log('[File] 已选择: '+f.name+' ('+size+')');
}else{fp.style.display='none'}
}

/** 清除已选文件 */
function clearFile(pType){
var fi=document.getElementById(pType+'FileInput');
if(fi)fi.value='';
var fp=document.getElementById(pType+'FilePreview');
if(fp)fp.style.display='none';
}

async function sendQAMsg(pType){
var inp=document.getElementById(pType+'Input'),msg=inp.value.trim();
// ★ 文件上传支持：检查是否有文件
var fileInp=document.getElementById(pType+'FileInput');
var selFile=fileInp&&fileInp.files[0]?fileInp.files[0]:null;
if(!msg&&!selFile)return;
if(msg){inp.value='';inp.style.height='auto'}
var cap=pType.charAt(0).toUpperCase()+pType.slice(1);
var msgCont=document.getElementById('qaMsg'+cap),welcome=msgCont.querySelector('.qa-welcome');
if(welcome)welcome.remove();

// 构建用户消息显示内容
var displayMsg=escHTML(msg);
if(selFile){
// 文件标签用带有样式的芯片显示，更醒目
var fileTag=' <span style="display:inline-flex;align-items:center;gap:4px;background:#e8f0fe;color:#256EFF;padding:3px 10px;border-radius:6px;font-size:13px;font-weight:500;margin:2px 0;">📎 '+escHTML(selFile.name)+'</span>';
displayMsg=(msg?displayMsg+fileTag:fileTag);
}

var userDiv=document.createElement('div');userDiv.className='qa-msg user';
userDiv.innerHTML='<div class="qa-msg-avatar">\uD83D\uDC64</div><div class="msg-bubble">'+displayMsg+'</div>';
msgCont.appendChild(userDiv);

var botId='qb_'+Date.now();
var botDiv=document.createElement('div');botDiv.className='qa-msg bot';
botDiv.innerHTML='<div class="qa-msg-avatar"><img src="/images/bot-avatar.png" alt="bot"></div><div class="msg-bubble" id="'+botId+'">\u6b63\u5728\u601d\u8003\u4e2d...</div></div>';
msgCont.appendChild(botDiv);msgCont.scrollTop=msgCont.scrollHeight;

try{
// ★ 文件处理：提取文档内容（让Bot能真正读取）
var extractedText='';
var fileUrl=null;

if(selFile){
// 1. 先上传文件（保留原逻辑，用于存档）
var fd=new FormData();fd.append('file',selFile);
try{var upResp=await authFetch('/api/upload',{method:'POST',body:fd});var upJ=await upResp.json();if(upJ.code===0){fileUrl=upJ.data.filePath;console.log('[QA] 文件已上传:',fileUrl)}}catch(ue){console.warn('[QA] 上传跳过:',ue)}

// 2. 提取文件文本内容（核心！）
showToast('正在解析文档内容...','info');
extractedText=await extractFileText(selFile);

// 3. 如果是图片，用 base64 URL 方式传递
var imgExts=['png','jpg','jpeg','gif','webp','bmp'];
var ext=selFile.name.split('.').pop().toLowerCase();
if(imgExts.indexOf(ext)>=0){
extractedText='[用户上传了图片: '+selFile.name+']';
fileUrl='/uploads/'+selFile.name; // 上传后的路径
}
}

// ★ 构建消息：用户的文字 和 文档内容分开
var userMsg=msg||(selFile?'':'你好');
var docContent=extractedText||null;

// 发送消息时携带文件信息，但用户消息只存原始文字
var curConvId=activeConvIds[pType]||null;
var sendBody={message:userMsg,userId:currentUser.username,type:pType,localConversationId:curConvId};
if(fileUrl)sendBody.fileUrl=fileUrl;
if(selFile)sendBody.fileInfo={name:selFile.name,url:fileUrl};
if(docContent)sendBody.fileContent=docContent; // 文档正文供Bot理解，但不存入用户消息
// ★ 清除文件预览和文件输入（数据已读取，再发一次就没了）
clearFile(pType);

console.log('[QA] 发送 '+pType+' 消息, localConversationId:', curConvId||'(null)', '用户文字:', userMsg.substring(0,50), docContent?'| 附文档:'+docContent.length+'字':'');
var resp=await authFetch(API_BASE,{method:'POST',body:JSON.stringify(sendBody)});
if(!resp.ok)throw new Error('\u8bf7\u6c42\u5931\u8d25:'+resp.status);
var reader=resp.body.getReader(),dec=new TextDecoder(),buf='',full='',curEvt='';
while(true){
var rd=await reader.read();if(rd.done)break;buf+=dec.decode(rd.value,{stream:true});var lines=buf.split('\n');buf=lines.pop()||'';
for(var li=0;li<lines.length;li++){
var line=lines[li].trim();if(!line)continue;
if(line.startsWith('event:')){curEvt=line.replace(/^event:\s*/,'').trim();continue}
if(!line.startsWith('data:'))continue;
try{
var jsStr=line.replace(/^data:\s*/,'').trim();
if(!jsStr||jsStr==='[DONE]')continue;
var d=JSON.parse(jsStr);
// ★ 服务端发送的对话状态通知
if(d.type==='__conv_status__'){
console.log('[ConvStatus] '+pType+' Coze convId:', d.conversation_id, '| 本地convId:', d.localConversationId, d.isNew?'(新对话)':'(续接)');
// 如果 __conv_created__ 没来得及处理，用 __conv_status__ 中的 localConversationId 兜底
if(d.localConversationId&&!activeConvIds[pType]){
activeConvIds[pType]=d.localConversationId;
console.log('[ConvStatus] ★ 兜底设置 activeConvIds['+pType+'] =', d.localConversationId);
}}
// ★ ★ 服务端新建对话通知（自动绑定后续消息到同一对话）
if(d.type==='__conv_created__'&&d.conversationId){
activeConvIds[pType]=d.conversationId;
console.log('[ConvCreated] '+pType+' 绑定对话:', d.conversationId);
loadConvList(pType);}
// 答案内容：只保存到 full，不更新 UI（流结束后统一输出）
if(d.type==='answer'&&d.content){
var txt=extractText(d);
if(txt)full=txt;
}
// text 类型不再单独处理（与 answer 内容相同，避免重复）
// completed 事件只用于确认流结束，不重复处理其内部 answer 内容
// 跳过工具调用等中间事件
else if(['verbose','tool_start','plugin_start','function_call','interrupt','follow_up'].indexOf(d.type)>=0)continue;
// 错误处理（Coze API 错误）
if(d.code!==undefined&&d.code!==0){document.getElementById(botId).innerHTML='<em style="color:#e74c3c;">'+(d.msg||'API错误')+'</em>';return}
// ★ 服务端错误通知
if(d.type==='__error__'&&d.msg){
document.getElementById(botId).innerHTML='<em style="color:#e74c3c;">❌ '+(d.msg||'API连接错误')+'</em>';return
}
}catch(err){}
} // end for
} // end while
// ★ 流结束后一次性输出完整内容
if(full.trim()){
document.getElementById(botId).innerHTML=renderMsg(full);
msgCont.scrollTop=msgCont.scrollHeight;
}else{
document.getElementById(botId).innerHTML='<em style="color:#bbb;">(\u6682\u65e0\u56de\u590d\uff0c\u53ef\u5c1d\u8bd5\u6362\u4e2a\u95ee\u6cd5)</em>'
}
}catch(err){
console.error('[QA]',err);
var el=document.getElementById(botId);
if(el)el.innerHTML='<em style="color:#bbb;">\u7f51\u7edc\u9519\u8bef\uff0c\u8bf7\u68c0\u67e5\u8fde\u63a5</em>'
}
}


/**
 * 清空聊天区域（显示欢迎页）
 */
function clearChatArea(pType){
var cap=pType.charAt(0).toUpperCase()+pType.slice(1);
var msgCont=document.getElementById('qaMsg'+cap);
// 重建欢迎屏（含推荐问题）
var chipInfo=`<div class="qa-chips"><span class="qa-chip" onclick="fillQA('info','泰迪杯数据挖掘挑战赛是什么？参赛条件是什么？')">泰迪杯是什么比赛？</span><span class="qa-chip" onclick="fillQA('info','近期有哪些适合大学生参加的数学建模类竞赛？')">近期数学建模竞赛有哪些？</span><span class="qa-chip" onclick="fillQA('info','挑战杯河北省大学生课外学术科技作品竞赛的参赛要求？')">挑战杯参赛要求？</span><span class="qa-chip" onclick="fillQA('info','机器人大赛有哪些类别？如何报名？')">机器人大赛类别与报名</span><span class="qa-chip" onclick="fillQA('info','蓝桥杯比赛的含金量和赛制是怎样的？')">蓝桥杯含金量与赛制</span></div>`;
var chipGuide=`<div class="qa-chips"><span class="qa-chip" onclick="fillQA('guide','如何准备数据挖掘比赛的初赛？需要掌握什么技能？')">如何准备数据挖掘初赛？</span><span class="qa-chip" onclick="fillQA('guide','赛前需要准备哪些材料和工具？')">赛前准备材料清单？</span><span class="qa-chip" onclick="fillQA('guide','比赛当天需要注意什么流程和事项？')">赛场注意事项？</span><span class="qa-chip" onclick="fillQA('guide','赛后如何总结经验并持续提升？')">赛后经验总结方法？</span></div>`;
var chipRec=`<div class="qa-chips"><span class="qa-chip" onclick="fillQA('rec','我是计算机专业的学生，想参加数据挖掘类的比赛')">计算机专业·数据挖掘方向</span><span class="qa-chip" onclick="fillQA('rec','我是新手，想找一些入门友好的比赛')">新手入门友好比赛</span><span class="qa-chip" onclick="fillQA('rec','我参加过泰迪杯，还有什么相似比赛推荐？')">已参加泰迪杯·相似推荐</span><span class="qa-chip" onclick="fillQA('rec','我想了解机器人类相关比赛的信息')">机器人相关比赛</span></div>`;
var welcomeMap={
info:'<img src="/images/bot-avatar.png" alt="赛小宝" class="qa-welcome-icon"><h2>有什么我能帮你的吗？</h2><p>我是赛小宝，你的智能赛事信息助手</p>'+chipInfo,
guide:'<img src="/images/bot-avatar.png" alt="赛小宝" class="qa-welcome-icon"><h2>有什么指导问题？尽管问我</h2><p>从报名到领奖，全程为你解答</p>'+chipGuide,
rec:'<img src="/images/bot-avatar.png" alt="赛小宝" class="qa-welcome-icon"><h2>让我来帮你找到最适合的比赛</h2><p>告诉我你的情况，我为你定制推荐</p>'+chipRec
};
msgCont.innerHTML='<div class="qa-welcome">'+welcomeMap[pType]+'</div>';
}

/**
 * 格式化时间为 "x小时前" / "昨天" / "MM-DD"
 */
function formatTimeAgo(isoStr){
if(!isoStr)return '';
var d=new Date(isoStr),now=new Date(),diffMs=now-d,diffMin=Math.floor(diffMs/60000),diffHr=Math.floor(diffMin/60);
if(diffHr<1)return diffMin<=1?'刚刚':diffMin+'分钟前';
if(diffHr<24)return diffHr+'小时前';
if(diffHr<48)return'昨天';
var m=d.getMonth()+1,day=d.getDate();
return(m<10?'0'+m:m)+'-'+(day<10?'0'+day:day)
}
/** 将ISO日期转为分组标签 */
function getDateGroup(isoStr){
var d=new Date(isoStr),now=new Date(),today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
var dDate=new Date(d.getFullYear(),d.getMonth(),d.getDate());
var diffDays=Math.floor((today-dDate)/86400000);
if(diffDays===0)return'今天';
if(diffDays===1)return'昨天';
if(diffDays<7)return'本周';
return(d.getFullYear())+'年'+(d.getMonth()+1)+'月';
}

// ========== 对话管理 ==========
// 每个页面当前激活的对话ID
var activeConvIds={info:null,guide:null,rec:null,awards:null};

/**
 * 新建对话
 */
async function createNewConv(pType){
try{
var r=await authFetch('/api/conversations',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:pType,title:'新对话'})});
var j=await r.json();
if(j.code===0&&j.data){
activeConvIds[pType]=j.data.id;
showToast('已创建新对话','success');
clearChatArea(pType);
// ★ 清除该页面已选择的文件及预览
var fi=document.getElementById(pType+'FileInput');
if(fi){fi.value='';console.log('[Conv] 已清除 '+pType+' 的文件选择');}
var fp=document.getElementById(pType+'FilePreview');
if(fp){fp.style.display='none';}
loadConvList(pType);
console.log('[Conv] 新建对话: '+j.data.id+' ['+pType+']');
}else{showToast('新建失败: '+(j.msg||'未知'),'error')}
}catch(e){console.error(e);showToast('网络错误','error')}
}

/**
 * 加载对话列表
 */
async function loadConvList(pType){
try{
var r=await fetch('/api/conversations?type='+pType,{headers:{'Authorization':'Bearer '+authToken}});
var j=await r.json();
if(j.code===0){renderConvList(j.data,pType)}
else console.error('[ConvList] 加载失败:',j.msg)
}catch(e){console.error(e)}
}

/**
 * 渲染对话列表侧边栏（带日期分组+消息预览+重命名）
 */
function renderConvList(list,pType){
var el=document.getElementById('convList'+pType.charAt(0).toUpperCase()+pType.slice(1));
if(!el)return;
if(!list.length){
el.innerHTML='<div class="conv-empty"><div class="conv-empty-icon">💬</div><div>暂无对话记录</div><div style="font-size:11px;color:#94a3b8;margin-top:4px">发送第一条消息后自动创建</div></div>';
return;
}
// 按日期分组
var groups={};
for(var i=0;i<list.length;i++){
var c=list[i];
var grp=getDateGroup(c.updatedAt);
if(!groups[grp])groups[grp]=[];
groups[grp].push(c);
}
// 分组顺序：今天→昨天→本周→更早（月份倒序）
var grpOrder=['今天','昨天','本周'];
var grpKeys=Object.keys(groups).sort(function(a,b){
var ia=grpOrder.indexOf(a),ib=grpOrder.indexOf(b);
if(ia>=0&&ib>=0)return ia-ib;
if(ia>=0)return -1;
if(ib>=0)return 1;
return b.localeCompare(a);
});
var html='';
for(var gi=0;gi<grpKeys.length;gi++){
var gk=grpKeys[gi];
var items=groups[gk];
html+='<div class="conv-group"><div class="conv-group-label">'+escHTML(gk)+'</div>';
for(var j=0;j<items.length;j++){
var c=items[j];
var isActive=c.id===activeConvIds[pType];
var lastMsg=c.lastMessage||'';
if(lastMsg){
// 如果是补全消息 "[当前赛事：XXX] XXX" → 去掉前缀
lastMsg=lastMsg.replace(/^(将\S+信息|\[\S+\])/,'').trim();
}
var timeAgo=formatTimeAgo(c.updatedAt);
var timeTip=c.updatedAt?new Date(c.updatedAt).toLocaleString():'';
html+=`<div class="conv-item${isActive?' active':''}" onclick="switchConv('${c.id}','${pType}')" ondblclick="renameConv('${c.id}','${pType}',this)">`+
'<div class="conv-item-dot"></div>'+
'<div class="conv-item-info">'+
'<div class="conv-item-title" title="点击切换，双击重命名">'+escHTML(c.title||'新对话')+'</div>'+
(lastMsg?'<div class="conv-item-preview" title="'+escHTML(lastMsg)+'">'+escHTML(lastMsg.substring(0,50))+'</div>':'')+
'<div class="conv-item-meta"><span class="conv-item-time" title="'+escHTML(timeTip)+'">'+timeAgo+'</span><span class="conv-item-count">'+c.messageCount+'条</span></div>'+
'</div>'+
'<button class="conv-del-btn" onclick="event.stopPropagation();showDeleteModal(\''+c.id+'\',\''+pType+'\')" title="删除对话">×</button>'+
'</div>';
}
html+='</div>';
}
el.innerHTML=html;
}

/** 双击重命名对话 */
function renameConv(convId,pType,el){
var titleEl=el.querySelector('.conv-item-title');
if(!titleEl)return;
var oldTitle=titleEl.textContent;
var inp=document.createElement('input');
inp.className='conv-rename-input';
inp.value=oldTitle;
inp.maxLength=30;
titleEl.textContent='';
titleEl.appendChild(inp);
inp.focus();
inp.select();
function finishRename(save){
var newTitle=inp.value.trim()||oldTitle;
if(save&&newTitle!==oldTitle&&newTitle.length>0){
authFetch('/api/conversations/'+convId+'/title',{
method:'PUT',headers:{'Content-Type':'application/json'},
body:JSON.stringify({title:newTitle})
}).then(function(r){return r.json()}).then(function(j){
if(j.code===0){console.log('[ConvRename] 成功:',newTitle)}
}).catch(function(e){console.error(e)});
}
titleEl.textContent=newTitle;
titleEl.title=newTitle;
}
inp.addEventListener('blur',function(){finishRename(true)});
inp.addEventListener('keydown',function(ev){
if(ev.key==='Enter'){ev.preventDefault();inp.blur()}
if(ev.key==='Escape'){ev.preventDefault();finishRename(false)}
});
}

/**
 * 切换到某个对话，加载历史消息
 */
async function switchConv(convId,pType){
try{
var r=await fetch('/api/conversations/'+convId,{headers:{'Authorization':'Bearer '+authToken}});
var j=await r.json();
if(j.code!==0||!j.data){showToast('加载对话失败','error');return}
var conv=j.data;
activeConvIds[pType]=convId;
// 更新列表高亮
loadConvList(pType);
// 显示消息
displayConvMessages(conv.messages,pType);
showToast('已切换至: '+conv.title,'success');
console.log('[Conv] 切换到: '+convId+' ['+pType+'] cozeConvId:',conv.cozeConversationId);
}catch(e){console.error(e);showToast('加载失败','error')}
}

/**
 * 在聊天区域显示已保存的消息
 */
function displayConvMessages(messages,pType){
if(!messages||!messages.length)return;
var cap=pType.charAt(0).toUpperCase()+pType.slice(1);
var msgCont=document.getElementById('qaMsg'+cap);
msgCont.innerHTML='';
for(var i=0;i<messages.length;i++){
var m=messages[i];
var div=document.createElement('div');
div.className='qa-msg '+(m.role==='user'?'user':'bot');
if(m.role==='user'){
// 用户消息：原始文本 + 文件标签（如果有）
var userContent=escHTML(m.content||'');
if(m.fileInfo){
// 避免重复显示文件名的标签
var hasFileTag=userContent.indexOf('📎 ')>=0;
if(!hasFileTag){
userContent+=' <span style="display:inline-flex;align-items:center;gap:4px;background:#e8f0fe;color:#256EFF;padding:2px 8px;border-radius:4px;font-size:12px;margin:2px 0;">📎 '+escHTML(m.fileInfo.name||'附件')+'</span>';
}
}
div.innerHTML='<div class="qa-msg-avatar">\uD83D\uDC64</div><div class="msg-bubble">'+userContent+'</div>';
}else{
div.innerHTML='<div class="qa-msg-avatar"><img src="/images/bot-avatar.png" alt="bot"></div><div class="msg-bubble">'+renderMsg(m.content)+'</div>';
}
msgCont.appendChild(div);
}
msgCont.scrollTop=msgCont.scrollHeight;
}

/**
 * 删除对话（使用模态弹窗）
 */
function showDeleteModal(convId,pType){
document.getElementById('mdlDeleteConvId').value=convId;
document.getElementById('mdlDeleteType').value=pType;
document.getElementById('deleteModal').classList.add('show');
}
async function confirmDeleteConv(){
var convId=document.getElementById('mdlDeleteConvId').value;
var pType=document.getElementById('mdlDeleteType').value;
if(!convId||!pType)return;
document.getElementById('deleteModal').classList.remove('show');
try{
var r=await authFetch('/api/conversations/'+convId,{method:'DELETE'});
var j=await r.json();
if(j.code===0){
if(activeConvIds[pType]===convId){activeConvIds[pType]=null;clearChatArea(pType)}
loadConvList(pType);
showToast('已删除','success')
}else{showToast('删除失败: '+(j.msg||''),'error')}
}catch(e){showToast('网络错误','error')}
}
var _allAwdRecords=[];var _statsData={};var _activeFilters={year:'',comp:'',level:''};

async function loadAwardData(){
try{var sr=await fetch('/api/showcase/stats'),sj=(await sr.json()).data||{},ar=await fetch('/api/showcase'),aj=(await ar.json()).data||{};
_allAwdRecords=aj.records||[];_statsData=sj;
renderAwardSidebar(sj);renderAwardTimeline(_allAwardsFiltered());
}catch(e){console.error(e)}}

function _awardsFiltered(){
var r=_allAwdRecords;
if(_activeFilters.year)r=r.filter(function(x){return x.year===_activeFilters.year});
if(_activeFilters.comp)r=r.filter(function(x){return x.competitionName===_activeFilters.comp});
if(_activeFilters.level)r=r.filter(function(x){return x.level===_activeFilters.level});
return r;
}

/* 渲染筛选栏 */
function renderAwardSidebar(s){
var yrs=[],comps=[];_allAwdRecords.forEach(function(r){
if(yrs.indexOf(r.year)<0)yrs.push(r.year);
if(comps.indexOf(r.competitionName)<0)comps.push(r.competitionName);
});
yrs.sort(function(a,b){return b-a});comps.sort();
// 年份
var yearHtml=`<div class="aw-filter-item${_activeFilters.year===''?' active':''}" onclick="applyFilter('year','')">全部<span class="aw-filter-badge" id="badgeYearAll">${_allAwdRecords.length}</span></div>`;
yrs.forEach(function(y){
var cnt=_allAwdRecords.filter(function(r){return r.year===y}).length;
yearHtml+=`<div class="aw-filter-item${y===_activeFilters.year?' active':''}" onclick="applyFilter('year','${y}')">${y}年<span class="aw-filter-badge">${cnt}</span></div>`;
});
document.getElementById('filterYear').innerHTML=yearHtml;
// 赛事分类（带图标）
var compIcons={'泰迪杯':'🏆','计算机设计':'💻','挑战杯':'🏅','机器人':'🤖'};
function getCompIcon(n){for(var k in compIcons){if(n.indexOf(k)>=0)return compIcons[k]}return '📋'}
var compHtml=`<div class="aw-filter-item${_activeFilters.comp===''?' active':''}" onclick="applyFilter('comp','')">${getCompIcon('')} 全部赛事<span class="aw-filter-badge">${_allAwdRecords.length}</span></div>`;
comps.forEach(function(c){
compHtml+=`<div class="aw-filter-item${c===_activeFilters.comp?' active':''}" onclick="applyFilter('comp','${escHTML(c)}')">${getCompIcon(c)} ${escHTML(c)}<span class="aw-filter-badge">${_allAwdRecords.filter(function(x){return x.competitionName===c}).length}</span></div>`;
});
document.getElementById('filterComp').innerHTML=compHtml;
// 等级
var lvItems=[{k:'全部等级',v:'',dot:''},{k:'一等奖',v:'一等奖',dot:'#F59E0B'},{k:'二等奖',v:'二等奖',dot:'#2563EB'},{k:'三等奖',v:'三等奖',dot:'#6366f1'}];
var lvHtml='';
lvItems.forEach(function(it){
var isActive=_activeFilters.level===it.v;
lvHtml+=`<div class="aw-filter-item${isActive?' active':''}" onclick="applyFilter('level','${it.v}')"${it.dot?` style="border-left-color:${it.dot}"`:''}>${it.dot?`<span class="aw-lv-dot" style="background:${it.dot}"></span>`:''}${it.k}<span class="aw-filter-badge">${it.v?_allAwdRecords.filter(function(x){return x.level===it.v}).length:_allAwdRecords.length}</span></div>`;
});
document.getElementById('filterLevel').innerHTML=lvHtml;
// 下拉框
var sel=document.getElementById('filterCompSelect');
if(sel){var opts='<option value="">全部赛事</option>';comps.forEach(function(c){opts+=`<option value="${escHTML(c)}">${escHTML(c)}</option>`});sel.innerHTML=opts}
var selY=document.getElementById('filterYearSelect');
if(selY){var optsY='<option value="">全部年份</option>';yrs.forEach(function(y){optsY+=`<option value="${y}">${y}年</option>`});selY.innerHTML=optsY}
}

/* 筛选逻辑 */
function applyFilter(type,val){
_activeFilters[type]=val;
['year','comp','level'].forEach(function(t){
var container=document.getElementById('filter'+t.charAt(0).toUpperCase()+t.slice(1));
if(container)container.querySelectorAll('.aw-filter-item').forEach(function(el){
var oc=el.getAttribute('onclick');
if(oc&&oc.indexOf("'"+_activeFilters[t]+"'")>=0)el.classList.add('active');
else el.classList.remove('active');
});
});
if(type==='year'){var s=document.getElementById('filterYearSelect');if(s)s.value=val||''}
if(type==='comp'){var s=document.getElementById('filterCompSelect');if(s)s.value=val||''}
if(type==='level'){var s=document.getElementById('filterLevelSelect');if(s)s.value=val||''}
renderAwardTimeline(_awardsFiltered());
}

/* 渲染时间轴 + 卡片（按参考图布局） */
function renderAwardTimeline(records){
var el=document.getElementById('awTimelineContent');if(!el)return;
records.sort(function(a,b){return(b.date||'').localeCompare(a.date||'')});
if(!records.length){el.innerHTML='<div class="aw-empty">🎯 暂无符合条件的获奖记录</div>';return}
var byY={};records.forEach(function(r){if(!byY[r.year])byY[r.year]=[];byY[r.year].push(r)});
var yrs=Object.keys(byY).sort(function(a,b){return b-a});
var html='';
yrs.forEach(function(y){
html+=`<div class="aw-year-anchor"><div class="aw-year-label">${y}年</div><div class="aw-card-wrap">`;
byY[y].forEach(function(r,i){
var cls=r.level==='一等奖'||r.level==='特等奖'?'gold':r.level==='三等奖'?'purple':'blue';
var isNational=(r.awardName||'').indexOf('国')>=0||(r.awardName||'').indexOf('国家')>=0;
var memberNames=(r.members||'赛小宝团队').split(/[,，、]/).filter(Boolean);
var certImg=r.certificate?(`<div class="aw-card-cert" onclick="event.stopPropagation();openCertDrawer(window._awRec_${r.id})"><img src="${r.certificate}" onerror="this.outerHTML='<div class=aw-card-cert-empty>📄</div>'" loading="lazy"></div>`):('<div class="aw-card-cert-empty">📄</div>');
var avatarsHtml='';
var showCount=Math.min(memberNames.length,4);
for(var a=0;a<showCount;a++){
avatarsHtml+=`<div class="aw-avatar" title="${escHTML(memberNames[a])}" style="background:linear-gradient(135deg,${['#60a5fa,#34d399,#f472b6,#fbbf24][a%4]},${['#3B82F6,#10B981,#EC4899,#F59E0B][a%4]})" alt="${escHTML(memberNames[a])}">${memberNames[a].charAt(0)}</div>`;
}
if(memberNames.length>4)avatarsHtml+=`<div class="aw-avatar-more">+${memberNames.length-4}</div>`;

html+=`<div class="aw-card" style="animation:fadeUp .3s ${i*0.05}s both">
<div class="aw-card-left"><div class="aw-card-bdg ${cls}">${escHTML(r.level)}</div><div class="aw-card-level-tag">${isNational?'🌐 国家级':'📍 省级'}</div></div>
<div class="aw-card-body"><div class="aw-card-title">${escHTML(r.competitionName)}${r.level==='一等奖'||r.level==='特等奖'?`（${isNational?'机器人赛道':'谷晗熙）}`:''}</div>
<div class="aw-card-meta">
${isNational?'<span>🌐 国家级</span>':'<span>📍 省级</span>'}
<span>📅 ${r.date||'-'}</span>
<span>🏅 ${r.level?r.level+'等':'-'}奖</span>
</div>
<div class="aw-card-team">团队成员：${memberNames.map(function(m){return escHTML(m)}).join('、')}</div>
${r.description?`<div class="aw-card-desc">获奖作品：${escHTML(r.description)}</div>`:''}</div>
<div class="aw-card-right"><div class="aw-card-avatars">${avatarsHtml}</div>
${certImg}
<button class="aw-card-btn" onclick="event.stopPropagation();openCertDrawer(window._awRec_${r.id})">查看证书</button></div></div>`;
window['_awRec_'+r.id]=r;
});
html+='</div></div>';
});
el.innerHTML=html;
}
function openCertDrawer(r){
document.getElementById('certOverlay').classList.add('show');
document.getElementById('certDrawer').classList.add('show');
var bd=document.getElementById('certDrawerBody');
var img=r.certificate||'/images/bot-avatar.png';
bd.innerHTML=`<img src="${img}" onerror="this.src='/images/bot-avatar.png'"><div class="cd-info"><div><strong>比赛：</strong>${escHTML(r.competitionName||'')}</div><div><strong>奖项：</strong>${escHTML(r.awardName||'')}</div><div><strong>等级：</strong>${escHTML(r.level||'')}</div><div><strong>时间：</strong>${r.date||'-'}</div><div><strong>描述：</strong>${escHTML(r.description||'')}</div></div><button class="cd-dl" onclick="window.open('${img}','_blank')">📥 查看原图</button>`;
}
function closeCertDrawer(){
document.getElementById('certOverlay').classList.remove('show');
document.getElementById('certDrawer').classList.remove('show');
}

/**
 * 荣誉智能检索：根据比赛名称搜索获奖记录，展示证书画廊+简要介绍
 */
function searchAwards(){
var t=document.getElementById('awardsSearchInput').value.trim();
if(!t){showToast('请输入比赛名称','info');return}
// 提取搜索关键词（去掉"获奖情况""证书""有哪些"等非关键词）
var kw=t.replace(/获奖|情况|证书|有哪些|展示|查看|查询|结果|搜索/g,'').trim();
if(!kw)kw=t;
console.log('[SearchAwards] 搜索词:', kw);
// 在本地数据中模糊匹配
var matched=_allAwdRecords.filter(function(r){
var n=(r.competitionName||'').toLowerCase();
return n.indexOf(kw.toLowerCase())>=0||n.indexOf(kw.replace(/杯/,'').toLowerCase())>=0;
});
if(matched.length===0){
// 无匹配 → 智能判断：可能是 Coze Bot 能回答的问题，交给 Bot
showToast('未找到本地记录，正在向智能体查询...','info');
sendQAMsg('awards');
return;
}
// 有匹配 → 展示证书画廊+总结
openCertGallery(matched,kw);
}
/**
 * 打开多证书画廊（支持左右翻页）
 * @param {Array} results 匹配的获奖记录列表
 * @param {string} keyword 搜索关键词
 */
var _certIdx=0,_certResults=[],_certKeyword='';
function openCertGallery(results,keyword){
_certIdx=0;_certResults=results;_certKeyword=keyword;
document.getElementById('certOverlay').classList.add('show');
document.getElementById('certDrawer').classList.add('show');
_renderCertSlide();
}
function _renderCertSlide(){
var rs=_certResults,idx=_certIdx,r=rs[idx];
if(!r)return;
var bd=document.getElementById('certDrawerBody');
var img=r.certificate||'/images/bot-avatar.png';
var cnt=rs.length;
var briefSummary=`<div class="cd-summary">🔍 <strong>${escHTML(_certKeyword)}</strong>：共找到 ${cnt} 条获奖记录</div>`;
var certHtml='<div class="cd-gallery">';
certHtml+=`<img src="${img}" onerror="this.src='/images/bot-avatar.png'" class="cd-cert-img">`;
if(cnt>1){
certHtml+='<div class="cd-nav">';
certHtml+=`<button class="cd-nav-btn" onclick="_certNav(-1)"${idx===0?' disabled':''}>‹</button>`;
certHtml+=`<span class="cd-nav-ct">${idx+1} / ${cnt}</span>`;
certHtml+=`<button class="cd-nav-btn" onclick="_certNav(1)"${idx>=cnt-1?' disabled':''}>›</button>`;
certHtml+='</div>';
}
certHtml+='</div>';
var infoHtml=`<div class="cd-info"><div><strong>比赛：</strong>${escHTML(r.competitionName||'')}</div><div><strong>奖项：</strong>${escHTML(r.awardName||'')}</div><div><strong>等级：</strong>${escHTML(r.level||'')}</div><div><strong>时间：</strong>${r.date||'-'}</div><div><strong>描述：</strong>${escHTML(r.description||'')}</div></div>`;
var allNames=[];
rs.forEach(function(x){if(allNames.indexOf(x.awardName)<0)allNames.push(x.awardName)});
var summaryHtml='<div class="cd-summary-box"><strong>📊 获奖汇总</strong><ul>';
allNames.forEach(function(n){summaryHtml+='<li>'+escHTML(n)+'</li>'});
summaryHtml+='</ul></div>';
bd.innerHTML=briefSummary+summaryHtml+certHtml+infoHtml+`<button class="cd-dl" onclick="window.open('${img}','_blank')">📥 查看原图</button>`;
}
function _certNav(dir){
_certIdx+=dir;
if(_certIdx<0)_certIdx=0;
if(_certIdx>=_certResults.length)_certIdx=_certResults.length-1;
_renderCertSlide();
}
function fillSearch(t){var i=document.getElementById('awardsInput');if(i){i.value=t;i.focus();setTimeout(function(){sendQAMsg('awards')},100)}}


/* 粒子动画 */
var pc=null,pw=0,ph=0,pts=[];
function initParticles(){var c=document.getElementById('particleCanvas');if(!c)return;pc=c.getContext('2d');rp();for(var i=0;i<25;i++)pts.push({x:Math.random()*pw,y:Math.random()*ph,vx:(Math.random()-0.5)*0.4,vy:(Math.random()-0.5)*0.4,r:Math.random()*1.5+1});lp()}
function rp(){var c=document.getElementById('particleCanvas');if(!c)return;pw=c.width=window.innerWidth;ph=c.height=window.innerHeight}
function lp(){if(!pc)return;pc.clearRect(0,0,pw,ph);for(var i=0;i<pts.length;i++){var p=pts[i];p.x+=p.vx;p.y+=p.vy;if(p.x<0||p.x>pw)p.vx*=-1;if(p.y<0||p.y>ph)p.vy*=-1;pc.beginPath();pc.arc(p.x,p.y,p.r,0,Math.PI*2);pc.fillStyle='rgba(37,99,235,0.1)';pc.fill();for(var j=i+1;j<pts.length;j++){var q=pts[j];var dx=p.x-q.x,dy=p.y-q.y;if(Math.sqrt(dx*dx+dy*dy)<100){pc.beginPath();pc.moveTo(p.x,p.y);pc.lineTo(q.x,q.y);pc.strokeStyle='rgba(37,99,235,0.04)';pc.stroke()}}}requestAnimationFrame(lp)}
window.addEventListener('resize',rp);
function initAwardsPage(){initParticles();loadAwardData()}

// ========== 快速提问弹窗 ==========
function toggleQC(){document.getElementById('qcPopup').classList.toggle('show')}
function sendQC(){
var inp=document.querySelector('.qc-input'),msg=inp.value.trim();
if(!msg){alert('\u8bf7\u8f93\u5165\u95ee\u9898\u54e6~');return}
showPage('info');setTimeout(function(){var fi=document.getElementById('infoInput');if(fi){fi.value=msg;sendQAMsg('info')}},300);toggleQC()
}
function refreshRec(){showPage('recommend');var ri=document.getElementById('recInput');if(ri){ri.value='\u4e3a\u6211\u63a8\u8350\u4e00\u4e9b\u5408\u5408\u6211\u7684\u6bd4\u8d5b';ri.focus()}}

// ========== 文件选择反馈 ==========
['info','guide','rec'].forEach(function(pt){
var fi=document.getElementById(pt+'FileInput');
if(!fi)return;
fi.addEventListener('change',function(){
if(fi.files[0]){
console.log('[File] '+pt+' 选择文件: '+fi.files[0].name+' ('+(fi.files[0].size/1024).toFixed(1)+'KB)');
}
});
});

// 初始化
document.addEventListener('DOMContentLoaded',function(){loadHomeData()});
