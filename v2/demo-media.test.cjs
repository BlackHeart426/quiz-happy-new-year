const test=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createServer}=require('node:net');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright-core');
const fs=require('node:fs');
const control=(page,id)=>page.locator('[data-tid="'+id+'"]');

const categories=JSON.parse(fs.readFileSync(join(__dirname,'../demo.json'),'utf8')).rounds[0].categories;

async function startDemo(t) {
  const listener=createServer(); listener.listen(0,'127.0.0.1'); await once(listener,'listening');
  const port=listener.address().port; await new Promise(resolve=>listener.close(resolve));
  const server=spawn(process.execPath,[join(__dirname,'server.mjs')],{env:{...process.env,QUIZ_PORT:String(port)}});
  t.after(()=>server.kill()); await once(server.stdout,'data');
  const browser=await chromium.launch({channel:'chrome'}); t.after(()=>browser.close());
  const offline=await browser.newPage(), host=await browser.newPage(), player=await browser.newPage();
  for(const page of [offline,host,player]) page.setDefaultTimeout(15000);
  const base='http://127.0.0.1:'+port;
  await offline.goto(pathToFileURL(join(__dirname,'../index.html')).href);
  await host.goto(base+'/host');
  for(const page of [offline,host]) {
    await control(page,'settings').click();
    await control(page,'quiz-file').setInputFiles(join(__dirname,'../demo.json'));
    await control(page,'save-settings').click();
  }
  await control(host,'start').click(); await player.goto(base+'/play'); await control(player,'hero-0').click();
  return {offline,host,player};
}

test('Два демонстрационных видео воспроизводятся до и после ответа в обоих режимах', async t=>{
  const {offline,host,player}=await startDemo(t);
  const rows=['next','silent'].map(id=>categories.findIndex(c=>c.questions.some(q=>q.id===id)));
  assert(rows.every(row=>row>=0));
  for(const row of rows) for(const page of [offline,host]) {
    await control(page,'card-'+row+'-0').click();
    await page.waitForFunction(()=>document.querySelector('.question-media-stage video')?.readyState>=2);
    await page.locator('.question-media-stage video').evaluate(v=>v.play());
    await page.waitForFunction(()=>document.querySelector('.question-media-stage video')?.currentTime>0);
    if(page===host) {
      await player.waitForFunction(()=>document.querySelector('video.question-asset')?.readyState>=2);
      await player.reload();
      await player.waitForFunction(()=>document.querySelector('video.question-asset')?.readyState>=2);
      await player.locator('video.question-asset').evaluate(v=>v.play());
      await player.waitForFunction(()=>document.querySelector('video.question-asset')?.currentTime>0);
    }
    await control(page,'reveal').click();
    await page.waitForFunction(()=>document.querySelector('.answer video')?.readyState>=2);
    if(page===host) await player.waitForFunction(()=>document.querySelector('video.question-asset')?.getAttribute('src')?.includes('/revealed-attachment/'));
    await control(page,'board').click();
  }
});

async function checkWindow(page, q, revealed) {
  assert.equal(await page.locator('#players:visible,.scores:visible').count(),0,q.id);
  const frame=page.locator('.question-window');
  const heading=page.locator('.question-heading');
  assert.equal(await heading.textContent(),q.title || q.prompt,q.id);
  const box=await frame.boundingBox();
  const title=await heading.boundingBox();
  assert(title.y+title.height<=box.y,q.id+' — вопрос над окном');
  assert(Math.abs(box.x+box.width/2-page.viewportSize().width/2)<2,q.id+' — окно по центру');
  const media=revealed ? q.answerMedia : q.questionMedia;
  if(media) {
    const tag=media[0].type==='image'?'img':media[0].type;
    await page.waitForFunction(tag=>{
      const asset=document.querySelector('.question-window '+tag);
      return tag==='img' ? asset?.naturalWidth>0 : asset?.readyState>=1;
    },tag);
    if(tag==='video') {
      const video=frame.locator('video');
      const screen=await video.boundingBox();
      assert(Math.abs(screen.width-screen.height*16/9)<1,q.id+' — видеоплеер 16:9');
      assert(screen.y>=box.y && screen.y+screen.height<=box.y+box.height,q.id+' — видео внутри окна');
      assert.equal(await video.evaluate(el=>getComputedStyle(el).objectFit),'contain');
    }
  } else assert.equal(await frame.locator('img,video,audio').count(),0,q.id);
  if(revealed) {
    assert.equal(await frame.locator('.prompt').count(),0,q.id);
    assert.equal(await frame.locator('.answer h2').innerText(),q.answer,q.id);
  } else {
    assert.equal(await frame.locator('.answer h2').count(),0,q.id);
    if(!media) assert.equal(await frame.locator('.prompt').innerText(),q.prompt,q.id);
    if(q.id==='emoji') {
      const clue=await frame.locator('.clue-emoji').boundingBox();
      assert(clue.height>title.height*2,q.id);
      assert(Math.abs(clue.y+clue.height/2-box.y-box.height/2)<2,q.id);
    }
  }
  assert(await page.locator('main').evaluate(main=>main.scrollWidth<=main.clientWidth+1),q.id);
  return box;
}

test('Все форматы демо меняют содержимое одного окна у ведущего, офлайн и на телефоне',async t=>{
  const {offline,host,player}=await startDemo(t);
  await offline.setViewportSize({width:1493,height:760});
  await host.setViewportSize({width:1280,height:720});
  await player.setViewportSize({width:375,height:812});
  const screens=[offline,host];
  const positions=new Map();
  for(const [row,category] of categories.entries()) {
    const q=category.questions[0];
    await Promise.all(screens.map(page=>control(page,'card-'+row+'-0').click()));
    await player.locator('#answer:enabled').waitFor();
    const mobile=await checkWindow(player,q,false);
    if(!positions.has(player)) positions.set(player,mobile);
    assert.deepEqual(mobile,positions.get(player),q.id+' — размер окна на телефоне');
    const before=await Promise.all(screens.map(async page=>{
      await control(page,'reveal').waitFor();
      const box=await checkWindow(page,q,false);
      const button=await control(page,'reveal').boundingBox();
      if(!positions.has(page)) positions.set(page,box);
      assert.deepEqual(box,positions.get(page),q.id+' — размер окна одинаков для всех вопросов');
      assert(button.y>=box.y+box.height+10,q.id+' — отступ перед кнопкой');
      const footer=await page.locator('footer').boundingBox();
      assert(button.y+button.height<=footer.y,q.id+' — кнопка видна целиком');
      return box;
    }));
    await Promise.all(screens.map(page=>control(page,'reveal').click()));
    await player.locator('#answer:disabled').waitFor();
    assert.deepEqual(await checkWindow(player,q,true),mobile,q.id+' — ответ на телефоне в том же окне');
    await Promise.all(screens.map(async (page,i)=>{
      const box=await checkWindow(page,q,true);
      assert.deepEqual(box,before[i],q.id+' — окно осталось на месте');
      const footer=await page.locator('footer').boundingBox();
      const bottom=page===host ? await control(page,'show-answers').boundingBox() : box;
      assert(bottom.y>=box.y+box.height+10 || page===offline,q.id+' — кнопка ответов под окном');
      assert(bottom.y+bottom.height<=footer.y,q.id+' — всё видно до нижней панели');
      await control(page,'board').click();
    }));
  }
});

test('Старый формат с эмодзи после двоеточия отделяет загадку от вопроса',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(pathToFileURL(join(__dirname,'../index.html')).href);
  const q={id:'emoji',points:100,prompt:'Угадайте мультфильм по эмодзи: 🦁👑',answer:'Король Лев'};
  const pack={schemaVersion:1,title:'Квиз',rounds:[{title:'Раунд',categories:[{title:'Эмодзи',questions:[q]}]}]};
  await control(page,'settings').click();
  await control(page,'quiz-file').setInputFiles({name:'emoji.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(pack))});
  await control(page,'save-settings').click();
  await control(page,'card-0-0').click();
  await page.reload();
  assert.equal(await page.locator('.question-heading').innerText(),'Угадайте мультфильм по эмодзи');
  assert.equal(await page.locator('.question-window .clue-emoji').innerText(),'🦁👑');
  await control(page,'reveal').click();
  await page.reload();
  assert.equal(await page.locator('.question-window .answer h2').innerText(),q.answer);
  assert.equal(await page.locator('.clue-emoji').count(),0);
});

test('Карточка сразу открывает задание и запускает один таймер для ведущего и игрока',async t=>{
  const {host,player}=await startDemo(t);
  const row=categories.findIndex(c=>c.questions[0].id==='picture');
  const tile=control(host,'card-'+row+'-0');
  await tile.click();
  await player.locator('#answer:enabled').waitFor();
  await control(host,'board').click();
  await tile.waitFor();
  assert(await tile.isEnabled());
  await tile.click();
  await control(host,'reveal').waitFor();
  const state=await host.evaluate(()=>fetch('/api/host').then(res=>res.json()));
  assert.equal(state.phase,'open');
  assert(state.question.deadline>state.now);
  await Promise.all([host.reload(),player.reload()]);
  await player.locator('#answer:enabled').waitFor();
  await player.locator('img.question-asset').waitFor();
  const reopened=await player.evaluate(()=>fetch('/api/play').then(res=>res.json()));
  assert.equal(reopened.question.deadline,state.question.deadline);
  await control(host,'reveal').click();
  await player.locator('.answer h2').waitFor();
});

test('Длинные формулировки загруженного набора оставляют один вопрос и сохраняют подсказку',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.goto(pathToFileURL(join(__dirname,'../index.html')).href);
  const questions=[
    {id:'image',points:100,prompt:'Что изображено на открытке? Подсказка рядом с ёлкой.',questionMedia:[{type:'image',src:'demo-media/post.jpg'}],answer:'Дом'},
    {id:'text',points:200,prompt:'На конверте есть оттиск. Как он называется?',answer:'Штемпель'},
    {id:'title',points:300,title:'Какая это река? Сложите части слова.',prompt:'ВОЛ + ГА',answer:'Волга'}
  ];
  const pack={schemaVersion:1,title:'Квиз',rounds:[{title:'Раунд',categories:[{title:'Загадки',questions}]}]};
  await control(page,'settings').click();
  await control(page,'quiz-file').setInputFiles({name:'pack.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(pack))});
  await control(page,'save-settings').click();
  for(const [i,[heading,hint]] of [
    ['Что изображено на открытке?','Подсказка рядом с ёлкой.'],
    ['Как он называется?','На конверте есть оттиск.'],
    ['Какая это река?','Сложите части слова.']
  ].entries()){
    await control(page,'card-0-'+i).click();
    assert.equal(await page.locator('.question-heading').innerText(),heading);
    assert((await page.locator('.question-window').innerText()).includes(hint));
    if(i===0) await page.waitForFunction(()=>document.querySelector('.question-window img')?.naturalWidth>0);
    await control(page,'reveal').click();
    assert.equal(await page.locator('.question-heading').innerText(),heading);
    assert.equal(await page.locator('.answer h2').innerText(),questions[i].answer);
    await control(page,'board').click();
  }
});
