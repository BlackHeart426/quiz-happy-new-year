const endpoint = '/api/play';
const scene = document.querySelector('#scene');
const message = document.querySelector('#message');
document.querySelector('#role').textContent = 'Участник · V2';
const html = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const portrait = i => '<span aria-hidden="true" class="portrait portrait-'+i+'"></span>';
let state, layout, drawn = -1, remainingUntil = 0, submittingTurn = null;
async function request(data) {
  const options=data ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)} : {cache:'no-store'};
  const response = await fetch(endpoint,{...options,signal:AbortSignal.timeout(8000)});
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}
function board() {
  return '<h2>Вы в игре</h2><p>Когда ведущий откроет вопрос, здесь появится поле для ответа.</p><p class="own-score" aria-live="polite"></p>';
}
const draftKey='quiz-v2-answer-draft';
function readDraft(s){
  try {
    const draft=JSON.parse(localStorage.getItem(draftKey));
    if(draft?.turn===s.question.turn && draft.hero===s.hero && draft.base===s.ownAnswer)return draft.text;
  } catch {}
  return s.ownAnswer || '';
}
function rememberDraft(s,text){
  try {
    if(text===s.ownAnswer)localStorage.removeItem(draftKey);
    else localStorage.setItem(draftKey,JSON.stringify({turn:s.question.turn,hero:s.hero,base:s.ownAnswer,text}));
  } catch {}
}
function card(s) {
  const q=s.question;
  let body='<p class="caption">'+html(q.category)+' · '+q.points+' очков</p>';
  function media(items) {
    return (items || []).map(item=>item.type==='image'
      ? '<figure><img class="question-asset" src="'+html(item.url)+'" alt="'+html(item.label)+'"></figure>'
      : '<figure><figcaption>'+html(item.label)+'</figcaption><'+item.type+' class="question-asset" controls playsinline preload="metadata" src="'+html(item.url)+'"></'+item.type+'></figure>').join('');
  }
  const items=s.phase==='review' ? s.media : q.media;
  body+=questionPanel(q,{
    hasQuestionMedia:q.media.length>0,
    media:items.length ? '<div class="media-wrap">'+media(items)+'</div>' : '',
    answer:s.correct, answerLabel:'Время вышло · Правильный ответ'
  },html);
  if(s.phase==='open') body+='<div id="progress" class="countdown-track" role="progressbar" aria-label="Оставшееся время в секундах" aria-valuemin="0" aria-valuemax="'+q.duration+'"><i aria-hidden="true"><quiz-sparkler class="ember"></quiz-sparkler></i></div>';
  {
    const open=s.phase==='open';
    const value=open?readDraft(s):s.ownAnswer || '';
    const feedback=value!==s.ownAnswer?'Черновик · ещё не отправлен':s.ownAnswer?'Ответ отправлен':open?'':'Ответ не отправлен';
    body+='<form id="answer-form"><label for="answer">Ваш ответ</label><textarea maxlength="500" id="answer" data-tid="answer" '+(open?'':'disabled')+'>'+html(value)+'</textarea>'+
      (open?'<button class="primary" type="submit" data-tid="send-answer" disabled>Отправить ответ</button>':'')+
      '<p class="feedback" role="status" id="saved">'+feedback+'</p></form>';
  }
  return body;
}
function clock() {
  if(state?.phase!=='open') return;
  const left=Math.max(0,remainingUntil-performance.now());
  const progress=document.querySelector('#progress');
  if(progress){
    const duration=state.question.duration;
    progress.style.setProperty('--remaining',Math.min(1,left/(duration*1000)));
    progress.setAttribute('aria-valuenow',Math.min(duration,Math.ceil(left/1000)));
    progress.toggleAttribute('data-expired',left===0);
  }
  const input=document.querySelector('#answer');
  if(input){
    input.disabled=left===0;
    const send=input.form.querySelector('[type=submit]');
    send.disabled=input.disabled || submittingTurn===state.question.turn || !input.value.trim() || input.value.trim()===state.ownAnswer;
    const label=state.ownAnswer?'Отправить исправление':'Отправить ответ';
    if(send.textContent!==label)send.textContent=label;
  }
}
function apply(s) {
  if(state && s.revision<state.revision)return;
  const phase=s.hero===null?'choose':s.phase;
  const key=[phase,s.question?.turn,s.roundIndex ?? s.round,s.hero].join('|');
  const fresh=key!==layout;
  if(phase==='open'){
    const deadline=performance.now()+s.question.deadline-s.now;
    remainingUntil=state?.phase==='open' && state.question.turn===s.question.turn ? Math.min(deadline,remainingUntil) : deadline;
  }
  const prior=state;
  state=s;
  if(!fresh && drawn===s.revision){clock();return;}
  layout=key; drawn=s.revision;
  document.querySelector('header h1').textContent=s.title;
  if(fresh) {
    scene.closest('main').scrollTop=0;
    if(phase==='choose') scene.innerHTML='<h2>Выберите героя</h2><div class="choices"></div><p id="return-help" hidden>Уже выбрали героя? Откройте прежнюю ссылку в том же браузере.</p>';
    else if(phase==='board')scene.innerHTML=board(s);
    else if(phase==='finish')scene.innerHTML='<h2>Итоги игры</h2><p class="own-score" aria-live="polite"></p>';
    else { scene.innerHTML=card(s); }
    message.textContent='';
  }
  if(phase==='choose'){
    const choices=document.querySelector('.choices');
    choices.innerHTML=s.heroes.map((h,i)=>'<button class="plain hero" data-action="join" data-tid="hero-'+i+'" data-hero="'+i+'" '+(h.taken?'disabled':'')+'>'+portrait(i)+html(h.name)+(h.taken?' · занят':'')+'</button>').join('');
    document.querySelector('#return-help').hidden=!s.heroes.some(h=>h.taken);
  }
  if(!fresh && phase==='open' && s.ownAnswer!==prior.ownAnswer){
    const input=document.querySelector('#answer');
    if(input.value===prior.ownAnswer)input.value=s.ownAnswer;
    rememberDraft(s,input.value);
    document.querySelector('#saved').textContent=input.value.trim()===s.ownAnswer?'Ответ отправлен':'Изменения ещё не отправлены';
  }
  if(s.hero!==null)document.querySelector('#role').textContent='Ваш герой · '+s.heroes[s.hero].name;
  const ownScore=scene.querySelector('.own-score');
  if(ownScore)ownScore.textContent='Ваш счёт · '+s.heroes[s.hero].score;
  clock();
}
async function poll() {
  try{apply(await request());if(message.dataset.network){message.textContent='';delete message.dataset.network;}}
  catch{message.dataset.network='1';message.textContent='Связь прервалась. Подключаемся снова…';}
  setTimeout(poll,500);
}
scene.addEventListener('input',event=>{
  if(event.target.id!=='answer')return;
  rememberDraft(state,event.target.value);
  document.querySelector('#saved').textContent=event.target.value.trim()===state.ownAnswer && state.ownAnswer ? 'Ответ отправлен' : '';
  clock();
});
scene.addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.target;
  const send=form.querySelector('[type=submit]');
  clock();
  if(!send || send.disabled || state.phase!=='open')return;
  const turn=state.question.turn;
  const text=form.elements.answer.value.trim();
  const status=form.querySelector('#saved');
  submittingTurn=turn;
  clock();
  status.textContent='Отправляем…';
  try{
    apply(await request({action:'answer',turn,text}));
    if(form.isConnected && state.phase==='open' && state.question.turn===turn)rememberDraft(state,form.elements.answer.value);
    status.textContent=form.elements.answer.value.trim()===text ? 'Ответ отправлен' : 'Изменения ещё не отправлены';
  }catch(error){
    if(state.question?.turn===turn && state.ownAnswer===text){
      status.textContent=form.elements.answer.value.trim()===text?'Ответ отправлен':'Изменения ещё не отправлены';
    }else{
      status.textContent=error instanceof TypeError || error.name==='TimeoutError' ? 'Нет подтверждения. Проверьте связь и попробуйте ещё раз.' : error.message;
    }
  }finally{
    if(submittingTurn===turn)submittingTurn=null;
    clock();
  }
});
scene.addEventListener('click',async event=>{
  const b=event.target.closest('button[data-action]');
  if(!b || b.disabled)return;
  if(b.dataset.action!=='join')return;
  try { apply(await request({action:'join',hero:Number(b.dataset.hero)})); }
  catch(error) { message.textContent=error.message; }
});
setInterval(clock,80);
poll();
