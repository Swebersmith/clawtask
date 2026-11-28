import QRCode from 'qrcode';

const $ = selector => document.querySelector(selector);
const app = $('#app'), login = $('#login'), setup = $('#setup'), workspace = $('#workspace');
const names = { overview:'概览', chat:'AI 对话', tasks:'任务管理', runs:'执行记录', wechat:'微信连接', settings:'设置' };
const types = { reminder:'提醒', website:'网站监控', rss:'RSS 更新', github:'GitHub 发布', 'github-search':'GitHub 搜索', api:'API 条件', summary:'AI 资讯总结' };
const states = { active:'启用', paused:'暂停', finished:'已完成', running:'运行中', queued:'排队中', failed:'失败', success:'成功', cancelled:'已取消', bound:'已连接', unbound:'未绑定', waiting:'待首次轮询', degraded:'轮询退避', expired:'登录失效', pending:'等待发送', sending:'发送中', accepted:'iLink 已接受', blocked:'等待恢复', unknown:'发送状态未知', none:'无推送' };
let zone = 'Asia/Shanghai', generation = 0, toastTimer, qrGeneration = 0;
const messages = [];
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
const date = ts => ts ? new Intl.DateTimeFormat('zh-CN', { dateStyle:'short', timeStyle:'short', timeZone:zone }).format(ts) : '—';
const tags = state => el('span', 'tag ' + (['active','success','bound','accepted'].includes(state) ? 'good' : ['failed','expired','blocked','degraded'].includes(state) ? 'bad' : ''), states[state] ?? state);
const option = (value, title) => Object.assign(el('option', '', title), { value });
function button(title, fn, cls) {
  const b = Object.assign(el('button', cls, title), { type:'button' });
  b.onclick = () => working(b, fn);
  return b;
}
function anchor(title, href) { return Object.assign(el('a', '', title), { href }); }
function toast(text, error = false) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.toggle('error', error);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}
async function working(b, fn) {
  if (b.disabled) return;
  b.disabled = true;
  try { await fn(); } catch (err) { toast(err.message, true); }
  finally { b.disabled = false; }
}
async function api(path, method = 'GET', data) {
  const response = await fetch('/api/' + path, { method, ...(data !== undefined ? { headers:{'Content-Type':'application/json'}, body:JSON.stringify(data) } : {}) });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(value.error || '请求失败，HTTP ' + response.status);
    error.status = response.status;
    if (error.status === 401 && path !== 'login') showLogin();
    throw error;
  }
  return value;
}
function showLogin(error = '') {
  closeSetup();
  app.hidden = true; login.hidden = false;
  $('#login-message').textContent = error;
  $('#password').focus();
}
function clearGeneratedKey() {
  const input = $('#setup-key-value');
  input.value = ''; input.hidden = true;
  $('#setup-copy').disabled = true;
}
function closeSetup() {
  setup.hidden = true;
  clearGeneratedKey();
}
function setupMessage(message = '') {
  const target = $('#setup-message');
  target.textContent = message;
  target.hidden = !message;
}
function showSetup(state) {
  app.hidden = true; login.hidden = true; setup.hidden = false;
  $('#setup-password').hidden = state.passwordConfigured;
  $('#setup-key').hidden = state.dataKeyConfigured;
  if (state.dataKeyConfigured) clearGeneratedKey();
  setupMessage();
}
async function readHealth() {
  const response = await fetch('/api/health', { cache:'no-store' });
  const state = await response.json();
  if (state.service !== 'clawtask') throw new Error('暂时无法检查设置。');
  return state;
}
async function showAccessPage(error, stillCurrent = () => true) {
  if (error.status === 503) {
    const state = await readHealth().catch(() => null);
    if (!stillCurrent()) return;
    if (state?.setup) { showSetup(state.setup); return; }
  }
  if (stillCurrent()) showLogin(error.status === 401 ? '' : error.message);
}
$('#setup-generate').onclick = () => {
  const input = $('#setup-key-value');
  input.value = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('');
  input.hidden = false;
  $('#setup-copy').disabled = false;
};
$('#setup-copy').onclick = async () => {
  const input = $('#setup-key-value');
  try { await navigator.clipboard.writeText(input.value); toast('已复制密钥'); }
  catch { input.select(); setupMessage('请使用系统快捷键复制密钥。'); }
};
$('#setup-check').onclick = () => working($('#setup-check'), async () => {
  const state = await readHealth();
  if (state.ready) { showLogin(); return; }
  if (state.setup) showSetup(state.setup);
  setupMessage(state.setup ? '仍有机密待配置。请在 Cloudflare 保存并部署后重试。' : '数据库尚未就绪，请检查 D1 迁移。');
});
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('theme', theme);
  $('#theme').textContent = theme === 'dark' ? '浅色模式' : '深色模式';
}
setTheme(localStorage.getItem('theme') === 'dark' ? 'dark' : 'light');
$('#theme').onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
$('#logout').onclick = () => working($('#logout'), async () => { await api('logout','POST'); messages.length = 0; showLogin(); });
$('#login-form').onsubmit = event => {
  event.preventDefault();
  const b = event.target.querySelector('button');
  void working(b, async () => {
    try {
      await api('login','POST',{ password:$('#password').value });
      $('#password').value = '';
      await render();
    } catch (error) {
      if (error.status === 503) await showAccessPage(error);
      else $('#login-message').textContent = error.message;
    }
  });
};

function header(target, title, action) {
  const h = el('div', 'page-head');
  h.append(el('h1','',title));
  if (action) h.append(action);
  target.append(h);
}
function panel(title, content) {
  const node = el('section','panel');
  if (title) node.append(el('h2','',title));
  if (content) node.append(content);
  return node;
}
const empty = text => el('p','empty',text);
function setZone(value) { zone = value || zone; $('#zone').textContent = zone; }
function detail(text) {
  const node = el('div','detail');
  const chunks = String(text || '').split(/(https:\/\/[^\s<>]+)/g);
  for (const [index, chunk] of chunks.entries()) {
    if (!(index % 2)) node.append(document.createTextNode(chunk));
    else {
      const a = anchor(chunk, chunk);
      a.target = '_blank'; a.rel = 'noopener noreferrer';
      node.append(a);
    }
  }
  return node;
}
const page = () => Object.hasOwn(names, location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
function taskList(rows, full) {
  const list = el('div');
  if (!rows.length) list.append(empty('暂无任务'));
  for (const task of rows) {
    const item = el('div','item');
    const left = el('div');
    left.append(el('h3','',task.title), el('div','meta',types[task.definition.type] + ' · 下次执行 ' + date(task.next_at)));
    const right = el('div','row');
    right.append(tags(task.status));
    if (full) {
      const action = (label, op, message) => button(label, async () => { await api('tasks/' + task.id + '/' + op,'POST',{}); toast(message); await render(); });
      right.append(button('编辑', () => editor(task)), action('执行','run','已加入执行队列'), task.status === 'active' ?
        action('暂停','pause','已暂停') : action('恢复','resume','已恢复'), button('删除', () => deleteTask(task), 'danger'));
    }
    item.append(left,right);
    list.append(item);
  }
  return list;
}
function runList(rows, full) {
  const list = el('div');
  if (!rows.length) list.append(empty('暂无执行记录'));
  for (const run of rows) {
    const row = el('details','item');
    row.open = false;
    const summary = el('summary');
    summary.append(el('strong','',run.title), document.createTextNode(' · ' + date(run.scheduled_at) + '  '), tags(run.status));
    if (run.delivery !== 'none') summary.append(document.createTextNode(' '), tags(run.delivery));
    row.append(summary);
    if (full) row.append(el('p','meta','尝试 ' + run.attempts + ' 次' + (run.duration_ms == null ? '' : ' · 耗时 ' + (run.duration_ms / 1000).toFixed(2) + ' 秒')));
    if (run.result || run.error) row.append(detail(run.result ?? run.error));
    if (run.delivery_error) row.append(el('p','error',run.delivery_error));
    if (full && ['blocked','failed','unknown'].includes(run.delivery)) row.append(button('重试微信推送', async () => {
      if (!window.confirm('重新发送可能产生一条重复微信消息。确认重试？')) return;
      await api('runs/' + run.id + '/redeliver','POST',{}); toast('已加入发送队列'); await render();
    }));
    list.append(row);
  }
  return list;
}
async function overview(target) {
  const data = await api('overview');
  setZone(data.timezone);
  header(target,'概览',button('创建任务', () => editor(), 'primary'));
  const cards = el('div','cards');
  const active = data.upcoming.filter(t => t.status === 'active');
  for (const [label, value, secondary, href] of [
    ['微信连接', states[data.wx.state] ?? '暂不可用', data.wx.pushBlock || data.wx.deliveryError || '最近轮询 ' + date(data.wx.lastPoll), '#wechat'],
    ['AI 模型', data.modelStatus?.ok ? '连接正常' : data.modelStatus ? '测试失败' : '待测试', data.model, '#settings'],
    ['启用任务', String(active.length), '查看任务管理', '#tasks']
  ]) {
    const card = el('div','card');
    card.append(anchor(label, href), el('strong','',value), el('p','muted small',secondary));
    cards.append(card);
  }
  target.append(cards);
  const usage = el('div','cards usage');
  for (const [key, label] of [['run','任务执行'],['ai','AI 调用'],['poll','微信轮询']]) {
    const box = el('div');
    const used = data.usage[key] ?? 0, cap = data.limits[key];
    box.append(el('p','muted',label), el('p','tile-count',used + ' / ' + cap));
    if (used >= cap) box.append(el('p','error small','本日额度已停用或用完'));
    usage.append(box);
  }
  usage.append(el('p','small muted','UTC 00:00 重置。模型接口报告 Token 时累计 ' + (data.usage.prompt_tokens ?? 0) + ' 输入 / ' + (data.usage.completion_tokens ?? 0) + ' 输出。'));
  target.append(panel('每日应用用量', usage), panel('最近执行', runList(data.runs, false)),
    panel('即将执行', taskList(active.sort((a,b) => a.next_at-b.next_at).slice(0,5), false)));
}
function conversation(target) {
  header(target,'AI 对话');
  const box = el('div','chatbox');
  const display = () => {
    box.replaceChildren();
    if (!messages.length) box.append(empty('例如：每天早上 8 点给我总结最新 AI 新闻。'));
    for (const [own,text] of messages) box.append(el('div','message' + (own ? ' own' : ''), text));
    box.scrollTop = box.scrollHeight;
  };
  const form = el('form','compose'), message = el('textarea');
  message.required = true; message.maxLength = 2000; message.placeholder = '输入指令'; message.setAttribute('aria-label','输入指令');
  const submit = el('button','primary','发送'), actions = el('div','row end');
  actions.append(submit);
  form.append(message, actions);
  form.onsubmit = event => {
    event.preventDefault();
    void working(submit, async () => {
      const text = message.value.trim();
      if (!text) return;
      messages.push([true,text]); message.value = ''; display();
      if (messages.length > 40) messages.splice(0, messages.length - 40);
      try { messages.push([false,(await api('chat','POST',{message:text})).reply]); }
      catch (error) { messages.push([false,error.message]); }
      display();
    });
  };
  const group = el('div');
  group.append(box,form);
  target.append(panel(null,group)); display();
}
const openDialog = (title, content) => {
  $('#dialog-content').replaceChildren(el('h2','',title), content);
  if (!$('#dialog').open) $('#dialog').showModal();
};
function field(label, key, value = '', choices, type = 'text') {
  const wrapper = el('label','',label);
  const control = el(choices ? 'select' : type === 'textarea' ? 'textarea' : 'input');
  control.name = key;
  if (choices) for (const [id,text] of Object.entries(choices)) control.append(option(id,text));
  else if (type !== 'textarea') control.type = type;
  if (type === 'checkbox') { wrapper.className = 'check'; control.checked = Boolean(value); wrapper.prepend(control); }
  else { control.value = value; wrapper.append(control); }
  return wrapper;
}
function formActions(form, label, cancel = false) {
  const row = el('div','row end');
  if (cancel) row.append(button('取消', () => $('#dialog').close()));
  const submit = el('button','primary',label);
  row.append(submit); form.append(row); return submit;
}
function editor(task) {
  const def = task?.definition;
  const schedule = def?.schedule ?? {}, p = def?.params ?? {};
  const form = el('form','stack'), grid = el('div','split');
  const mode = schedule.type === 'cron' ? 'cron' : schedule.type || 'daily';
  const literal = schedule.at ? new Date(schedule.at).toISOString() : '';
  grid.append(field('任务名称','title',def?.title || ''),field('任务类型','type',def?.type || 'reminder',types),
    field('时间计划','mode',mode,{ daily:'每日',weekly:'每周',monthly:'每月',once:'单次',interval:'固定间隔',cron:'Cron' }),
    field('时区','timezone',schedule.timezone || zone),field('执行时间','clock','08:00',null,'time'),
    field('星期','weekday','1',{1:'周一',2:'周二',3:'周三',4:'周四',5:'周五',6:'周六',0:'周日'}),
    field('日期（1–31）','monthday','1',null,'number'),field('间隔分钟','minutes',schedule.minutes || 30,null,'number'),
    field('单次执行时间（如 2026-12-01T08:00+08:00）','at',literal),field('五字段 Cron','cron',schedule.expression || '0 8 * * *'),
    field('仓库（owner/repo）','repo',p.repo || ''),field('查询或总结主题','query',p.query || ''),
    field('JSON 路径（点分）','path',p.path || ''),field('条件','operator',p.operator || 'change',{change:'值变化',eq:'等于',ne:'不等于',gt:'大于',gte:'大于等于',lt:'小于',lte:'小于等于'}),
    field('比较值','value',p.value || ''),field('最大重试次数（0–3）','retries',def?.retries ?? 2,null,'number'));
  form.append(grid,field('来源地址（每行一条，最多 3 条）','urls',(p.urls || []).join('\n'),null,'textarea'),
    field('提醒内容','text',p.text || '',null,'textarea'),
    field('附加提醒（单独发送，可留空）','reminder',def?.type === 'reminder' ? p.text || def.title : p.reminder || '',null,'textarea'),
    field('推送到微信','notify',def?.notify ?? true,null,'checkbox'));
  const f = form.elements;
  f.title.required = true;
  const sync = () => {
    const m = f.mode.value, t = f.type.value;
    for (const [key,show] of Object.entries({ clock:['daily','weekly','monthly'].includes(m), weekday:m==='weekly', monthday:m==='monthly', minutes:m==='interval', at:m==='once', cron:m==='cron',
      repo:t==='github', query:['github-search','summary'].includes(t), path:t==='api', operator:t==='api', value:t==='api'&&f.operator.value!=='change',
      urls:['website','rss','api','summary'].includes(t), text:t==='reminder', reminder:t==='summary' })) f[key].parentElement.hidden = !show;
  };
  form.onchange = sync;
  sync();
  const submit = formActions(form,'保存任务',true);
  form.onsubmit = event => {
    event.preventDefault();
    void working(submit, async () => {
      const m = f.mode.value, [h,n] = f.clock.value.split(':').map(Number);
      if (m === 'monthly' && (!Number.isInteger(Number(f.monthday.value)) || Number(f.monthday.value) < 1 || Number(f.monthday.value) > 31)) throw Error('日期必须在 1 到 31 之间');
      const expression = m === 'cron' ? f.cron.value : [n,h,m==='monthly'?f.monthday.value:'*','*',m==='weekly'?f.weekday.value:'*'].join(' ');
      const t = f.type.value;
      await api(task ? 'tasks/' + task.id : 'tasks',task ? 'PUT' : 'POST',{
        title:f.title.value,type:t,notify:f.notify.checked,retries:Number(f.retries.value),
        schedule:{ type:['once','interval'].includes(m)?m:'cron', timezone:f.timezone.value,
          ...(m==='once'?{at:f.at.value}:m==='interval'?{minutes:Number(f.minutes.value)}:{expression}) },
        params:{ text:f.text.value, reminder:t==='summary' ? f.reminder.value : '',
          urls:f.urls.parentElement.hidden?[]:f.urls.value.split('\n').map(line=>line.trim()).filter(Boolean),
          repo:f.repo.value,query:f.query.value,path:f.path.value,operator:f.operator.value,value:f.value.value }
      });
      $('#dialog').close(); toast('任务已保存'); await render();
    });
  };
  openDialog(task ? '编辑任务' : '创建任务', form);
}

async function deleteTask(task) {
  const result = await api('tasks/delete','POST',{ ids:[task.id] });
  const group = el('div','stack'), actions = el('div','row end');
  group.append(el('p','','确认删除「' + task.title + '」？'));
  actions.append(button('取消', () => $('#dialog').close()),button('确认删除', async () => {
    await api('tasks/confirm','POST',{code:result.code}); $('#dialog').close(); toast('已删除任务'); await render();
  },'danger'));
  group.append(actions); openDialog('删除任务',group);
}

async function wechatPage(target) {
  const data = await api('wechat/status');
  const info = el('div','stack'), qr = el('div','stack'), actions = el('div','row');
  info.append(tags(data.state),el('p','muted','绑定时间 ' + date(data.boundAt) + ' · 最近轮询 ' + date(data.lastPoll) + ' · 最近微信消息 ' + date(data.lastMessage)));
  for (const warning of [data.pushBlock,data.pollError,data.deliveryError]) if (warning) info.append(el('p','error',warning));
  const begin = button(data.bound?'重新绑定':'生成登录二维码', async () => {
    const marker = ++qrGeneration;
    const code = await api('wechat/qr/start','POST',{});
    const img = Object.assign(el('img','qr'),{alt:'请用微信扫描此登录二维码',width:210,height:210});
    img.src = /^data:image\/(?:png|jpeg);base64,[\w+/=]+$/.test(code.image) ? code.image : await QRCode.toDataURL(code.image,{width:210,margin:2});
    const note = el('p','muted','微信扫码后在手机上确认。');
    qr.replaceChildren(img,note);
    const poll = async (pin = '') => {
      if (marker !== qrGeneration || page() !== 'wechat' || Date.now() >= code.expires) return;
      const status = (await api('wechat/qr/status','POST',{pin})).state;
      if (marker !== qrGeneration || page() !== 'wechat') return;
      if (status === 'confirmed') { toast('已绑定，请在微信里给机器人发条消息'); await render(); return; }
      if (['expired','verify_code_blocked','binded_redirect'].includes(status)) {
        note.textContent = status === 'binded_redirect' ? '该微信已绑定，若需更换请在微信端解除原绑定后重新扫码。' : '二维码已失效，请生成新码。';
        return;
      }
      if (status.includes('need_verifycode')) {
        const form = el('form','stack'), submit = el('button','primary','提交验证码');
        form.append(field('微信显示的数字','pin'),submit);
        form.onsubmit = event => { event.preventDefault(); form.remove(); void poll(form.elements.pin.value).catch(error => { note.textContent = error.message; }); };
        note.textContent = '等待微信验证码';
        qr.querySelector('form')?.remove(); qr.append(form); return;
      }
      note.textContent = status === 'scaned' ? '已扫码，请在微信确认。' : '等待扫码或确认。';
      if (Date.now() < code.expires) setTimeout(() => { void poll().catch(error => { note.textContent = error.message; }); }, 1200);
      else note.textContent = '二维码已过期，请重新生成。';
    };
    void poll().catch(error => { note.textContent = error.message; });
  },'primary');
  actions.append(begin);
  if (data.bound) actions.append(button('测试消息',async () => {
    await api('wechat/test','POST',{}); toast('iLink 已接受，请在微信确认收到');
  }),button('解除绑定',async () => {
    if (!window.confirm('确认解除微信绑定？')) return;
    await api('wechat/unbind','POST',{}); toast('已解除绑定'); await render();
  },'danger'));
  info.append(actions,qr);
  header(target,'微信连接',button('刷新',render));
  target.append(panel('个人微信 ClawBot',info));
}
async function settingsPage(target) {
  const config = await api('settings'); setZone(config.timezone);
  header(target,'设置');
  const form = el('form','stack'), ai = el('div','split'), resources = el('div','split');
  ai.append(field('模型服务','provider',config.provider,{ workers:'Cloudflare Workers AI',custom:'OpenAI Compatible' }),
    field('模型名称','model',config.model), field('API Base URL','baseUrl',config.baseUrl),
    field(config.modelKeySet?'API Key（已配置，留空保留）':'API Key','modelKey','',null,'password'),
    field('最大输出 Token','maxTokens',config.maxTokens,null,'number'),field('Temperature（0–2）','temperature',config.temperature,null,'number'));
  ai.querySelector('[name=temperature]').step = '0.1';
  const aiPanel = el('div','stack');
  aiPanel.append(ai,field('系统提示词','system',config.system,null,'textarea'),field('清除模型 API Key','clearModel',false,null,'checkbox'),
    button('测试已保存的模型',async () => { await api('model/test','POST',{}); toast('结构化输出测试通过'); }));
  form.append(panel('模型',aiPanel));
  const network = el('div','stack');
  network.append(field('批准的任务来源域名（每行一个）','hosts',config.hosts.join('\n'),null,'textarea'),
    field('搜索 GET 地址','searchUrl',config.searchUrl),
    field(config.searchKeySet?'搜索 API Key（已配置，留空保留）':'搜索 API Key','searchKey','',null,'password'),field('清除搜索 API Key','clearSearch',false,null,'checkbox'));
  form.append(panel('联网',network));
  resources.append(field('默认时区','timezone',config.timezone),field('每日任务执行上限','runs',config.runs,null,'number'),
    field('每日 AI 调用上限','calls',config.calls,null,'number'),field('每日微信轮询上限','polls',config.polls,null,'number'),
    field('微信上下文使用时限（小时，0 由 iLink 决定）','contextHours',config.contextHours,null,'number'),field('启用微信轮询','poll',config.poll,null,'checkbox'));
  form.append(panel('资源与时区',resources),panel('记忆',field('启用长期记忆','memory',config.memory,null,'checkbox')));
  const submit = formActions(form,'保存设置');
  form.onsubmit = event => {
    event.preventDefault();
    void working(submit, async () => {
      const f = form.elements;
      const data = {};
      for (const key of ['provider','model','baseUrl','system','searchUrl','timezone']) data[key] = f[key].value;
      for (const key of ['maxTokens','temperature','runs','calls','polls','contextHours']) data[key] = Number(f[key].value);
      for (const key of ['poll','memory']) data[key] = f[key].checked;
      data.hosts = f.hosts.value.split('\n').map(line=>line.trim()).filter(Boolean);
      data.modelKey = f.clearModel.checked ? null : f.modelKey.value;
      data.searchKey = f.clearSearch.checked ? null : f.searchKey.value;
      await api('settings','PUT',data); toast('设置已保存'); await render();
    });
  };
  target.append(form);
  const rows = await api('memory');
  const memory = el('div','stack');
  if (!rows.length) memory.append(empty('暂无记忆'));
  for (const record of rows) {
    const item = el('div','item'), entry = el('div'), actions = el('div','row');
    entry.append(el('h3','',record.key),detail(record.value));
    actions.append(button('编辑',()=>memoryEditor(record)),button('删除',async() => {
      if (!window.confirm('确认删除这条记忆？')) return;
      await api('memory','DELETE',{key:record.key}); await render();
    },'danger'));
    item.append(entry,actions); memory.append(item);
  }
  const actions = el('div','row');
  actions.append(button('添加记忆',()=>memoryEditor()),button('清空记忆',async()=>{
    if (!window.confirm('确认清空全部记忆？')) return;
    await api('memory','DELETE',{confirm:'清空记忆'}); await render();
  },'danger'));
  memory.append(actions); target.append(panel('已保存的记忆',memory));
}
function memoryEditor(record) {
  const form = el('form','stack');
  form.append(field('名称','key',record?.key ?? ''),field('内容','value',record?.value ?? '',null,'textarea'));
  form.elements.key.readOnly = !!record;
  form.elements.key.required = true; form.elements.value.required = true;
  form.elements.key.maxLength = 70; form.elements.value.maxLength = 1200;
  const submit = formActions(form,'保存记忆',true);
  form.onsubmit = event => {
    event.preventDefault();
    void working(submit,async()=>{ await api('memory','PUT',{key:form.elements.key.value,value:form.elements.value.value}); $('#dialog').close(); await render(); });
  };
  openDialog(record ? '编辑记忆' : '添加记忆',form);
}
async function render() {
  const current = page(), marker = ++generation;
  qrGeneration++;
  const content = el('div');
  try {
    if (app.hidden && current !== 'overview') setZone((await api('settings')).timezone);
    if (current === 'overview') await overview(content);
    if (current === 'chat') conversation(content);
    if (current === 'tasks') {
      header(content,'任务管理',button('创建任务',()=>editor(),'primary'));
      content.append(panel(null,taskList(await api('tasks'),true)));
    }
    if (current === 'runs') {
      header(content,'执行记录',button('刷新',render));
      content.append(panel(null,runList(await api('runs'),true)));
    }
    if (current === 'wechat') await wechatPage(content);
    if (current === 'settings') await settingsPage(content);
  } catch (error) {
    if (marker !== generation) return;
    if (error.status === 401 || error.status === 503 && app.hidden) {
      await showAccessPage(error, () => marker === generation); return;
    }
    content.append(el('p','error',error.message));
  }
  if (marker !== generation) return;
  closeSetup();
  login.hidden = true; app.hidden = false;
  $('#breadcrumb').textContent = names[current];
  for (const a of document.querySelectorAll('[data-page]')) a.setAttribute('aria-current',a.dataset.page===current?'page':'false');
  workspace.replaceChildren(...content.childNodes);
}
window.addEventListener('hashchange',render);
void render();
