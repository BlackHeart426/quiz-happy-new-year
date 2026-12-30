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

async function startDemo(t, pack = join(__dirname,'../demo.json')) {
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
    await control(page,'quiz-file').setInputFiles(pack);
    await control(page,'save-settings').click();
  }
  await control(host,'start').click(); await player.goto(base+'/play'); await control(player,'hero-0').click();
  return {offline,host,player};
}

async function checkKeyboardSeek(page) {
  const seek=page.getByRole('slider',{name:'Перемотка'});
  await seek.press('Home');
  await page.waitForFunction(()=>{
    const media=document.querySelector('.media-stage audio, .media-stage video');
    return !media.seeking && media.currentTime===0;
  });
  await seek.press('ArrowRight');
  await page.waitForFunction(()=>{
    const media=document.querySelector('.media-stage audio, .media-stage video');
    return !media.seeking && Math.abs(media.currentTime-0.1)<0.001;
  });
}

async function checkSmoothProgress(page) {
  const moved=await page.locator('.media-stage').evaluate(async stage=>{
    const media=stage.querySelector('audio, video');
    const marker=stage.querySelector('.track-progress');
    // За один шаг перемотки (0,1 с) бегунок проходит несколько позиций.
    let previous;
    for(let i=0;i<20;i++) {
      await new Promise(requestAnimationFrame);
      const current={time:media.currentTime,x:marker.getBoundingClientRect().left};
      if(previous && current.time>previous.time && current.time-previous.time<0.1 &&
          current.x>previous.x && current.x-previous.x<marker.offsetWidth*0.1/media.duration) return true;
      previous=current;
    }
    return false;
  });
  assert(moved,'Ползунок движется между десятыми долями секунды');
}

test('Аудио вопроса запускается без нажатия на плеер офлайн, у ведущего и у игрока', async t=>{
  const {offline,host,player}=await startDemo(t);
  const row=categories.findIndex(c=>c.questions[0].id==='song');
  for(const page of [offline,host]) await control(page,'card-'+row+'-0').click();
  await Promise.all([offline,host,player].map(page=>page.waitForFunction(()=>{
    const audio=document.querySelector('.question-window audio');
    return audio?.currentTime>0 && !audio.muted && audio.volume>0;
  })));
  await checkSmoothProgress(offline);
});

test('Обложка аудио в фоторамке помещается над плеером и управляет воспроизведением', async t=>{
  const question={id:'cover',points:100,prompt:'Что звучит?',answer:'Мелодия',answerMedia:[
    {type:'image',src:'demo-media/post.jpg'}, {type:'audio',src:'demo-media/song.wav'}
  ]};
  const pack={schemaVersion:1,title:'Квиз',rounds:[{title:'Раунд',categories:[{title:'Музыка',questions:[question]}]}]};
  const {offline,host,player}=await startDemo(t,{name:'cover.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(pack))});
  await offline.setViewportSize({width:320,height:568});
  await player.setViewportSize({width:320,height:568});
  for(const page of [offline,host]) {
    await control(page,'card-0-0').click();
    await control(page,'reveal').click();
  }
  for(const page of [offline,host,player]) {
    await page.waitForFunction(()=>document.querySelector('.answer-cover')?.naturalWidth>0);
    const cover=page.locator('.track-toggle .photo-mount');
    assert.equal(await cover.locator('img').count(),1);
    const photo=await cover.boundingBox();
    const stage=await page.locator('.media-stage').boundingBox();
    const audio=page.locator('.music audio');
    const bar=page.locator('.track-bar');
    const controls=await bar.boundingBox();
    assert(await bar.evaluate(el=>el.scrollWidth<=el.clientWidth),'Кнопки помещаются в панель');
    const answer=await page.locator('.answer').boundingBox();
    assert(controls.y+controls.height<=answer.y+answer.height+1,'Плеер виден целиком');
    assert(photo.y>=stage.y-1 && photo.y+photo.height<=controls.y);
    assert(photo.x>=stage.x-1 && photo.x+photo.width<=stage.x+stage.width+1);
    await audio.evaluate(el=>{ el.pause(); el.currentTime=0; });
    await cover.click();
    await page.waitForFunction(()=>!document.querySelector('.music audio').paused);
    await cover.click();
    assert(await audio.evaluate(el=>el.paused));
    await bar.getByRole('button',{name:'Воспроизвести'}).click();
    await page.waitForFunction(()=>document.querySelector('.track-seek').valueAsNumber>0);
    await bar.getByRole('button',{name:'Пауза'}).click();
    await checkKeyboardSeek(page);
    await bar.getByRole('button',{name:'Выключить звук фрагмента'}).click();
    assert(await audio.evaluate(el=>el.muted));
    await bar.getByRole('button',{name:'Настройки плеера'}).click();
    await bar.getByRole('slider',{name:'Громкость'}).press('ArrowLeft');
    assert(await audio.evaluate(el=>!el.muted && el.volume===0.99));
    await bar.getByRole('combobox',{name:'Скорость'}).selectOption('1.5');
    assert.equal(await audio.evaluate(el=>el.playbackRate),1.5);
    assert.equal(await bar.getByRole('link',{name:'Скачать аудио'}).evaluate(el=>el.href),await audio.evaluate(el=>el.src));
    await page.keyboard.press('Escape');
    assert(await bar.locator('.track-options').isHidden());
  }
});

test('Два демонстрационных видео запускаются автоматически до и после ответа в обоих режимах', async t=>{
  const {offline,host,player}=await startDemo(t);
  await player.setViewportSize({width:320,height:568});
  const rows=['next','silent'].map(id=>categories.findIndex(c=>c.questions.some(q=>q.id===id)));
  assert(rows.every(row=>row>=0));
  for(const row of rows) for(const page of [offline,host]) {
    await control(page,'card-'+row+'-0').click();
    await page.waitForFunction(()=>document.querySelector('.question-media-stage video')?.readyState>=2);
    const stage=await page.locator('.question-media-stage').boundingBox();
    const tv=page.locator('.question-media-stage .television');
    assert(await tv.locator('.tuner').isVisible());
    const frame=await tv.boundingBox();
    assert(frame.width<=stage.width+1 && frame.height<=stage.height+1,'Телевизор целиком помещается в окно');
    assert(Math.abs(frame.width-stage.width)<1 || Math.abs(frame.height-stage.height)<1,
      'Телевизор занимает всё доступное место');
    const panel=tv.locator('.track-controls');
    const bar=await panel.boundingBox();
    const picture=await tv.locator('video').boundingBox();
    assert(bar.y>=picture.y+picture.height && bar.y+bar.height<=frame.y+frame.height,'Панель под экраном внутри телевизора');
    await page.waitForFunction(()=>document.querySelector('.track-seek').valueAsNumber>0);
    assert(await panel.getByRole('button',{name:'Пауза'}).isVisible());
    if(page===offline && row===rows[0]) await checkSmoothProgress(page);
    await tv.locator('video').click();
    assert(await tv.locator('video').evaluate(v=>v.paused));
    await checkKeyboardSeek(page);
    if(row===rows[0]) {
      await panel.getByRole('button',{name:'Развернуть видео'}).click();
      await page.waitForFunction(()=>document.fullscreenElement?.matches('.video-player'));
      assert(await tv.locator('.tuner').isHidden());
      await panel.getByRole('button',{name:'Настройки плеера'}).click();
      await panel.getByRole('combobox',{name:'Скорость'}).selectOption('1.5');
      assert.equal(await tv.locator('video').evaluate(v=>v.playbackRate),1.5);
      await panel.getByRole('button',{name:'Свернуть видео'}).click();
      await page.waitForFunction(()=>!document.fullscreenElement);
    }
    if(page===host) {
      await player.waitForFunction(()=>document.querySelector('video.question-asset')?.currentTime>0);
      await player.reload();
      await player.waitForFunction(()=>document.querySelector('video.question-asset')?.currentTime>0);
      assert(await player.locator('.track-bar').evaluate(el=>el.scrollWidth<=el.clientWidth));
    }
    await control(page,'reveal').click();
    await page.waitForFunction(()=>document.querySelector('.answer video')?.currentTime>0);
    assert(await page.locator('.answer .television .track-play').isVisible());
    if(page===host) {
      await player.waitForFunction(()=>document.querySelector('.answer video')?.currentTime>0);
      assert.match(await player.locator('.answer video').getAttribute('src'), /\/revealed-attachment\//);
    }
    await control(page,'board').click();
  }
});

test('На телефоне перемотка клипа доступна под видео в вопросе и ответе', async t=>{
  const {host,player}=await startDemo(t);
  const row=categories.findIndex(c=>c.questions[0].id==='silent');
  await control(host,'card-'+row+'-0').click();
  for(const revealed of [false,true]){
    if(revealed) await control(host,'reveal').click();
    const video=player.locator(revealed ? '.answer video' : 'video');
    await video.waitFor();
    await player.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
    await video.evaluate(v=>v.pause());
    const seek=player.locator('.track-seek');
    for(const [width,height] of [[320,568],[390,844],[844,390]]){
      await player.setViewportSize({width,height});
      const picture=await video.boundingBox();
      const panel=await player.locator('.track-controls').boundingBox();
      const slider=await seek.boundingBox();
      assert(panel.y>=picture.y+picture.height-1, 'Панель не перекрывает кадр');
      assert(slider.width>=panel.width*0.85 && slider.height>=32, 'Шкала занимает ширину панели');
      assert(await player.locator('.media-wrap, .answer:visible, .track-bar').evaluateAll(nodes=>
        nodes.every(el=>el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1)),
        'Клип и управление помещаются без внутренней прокрутки');
      await seek.click({position:{x:slider.width*0.75,y:slider.height/2}});
      assert(await video.evaluate(v=>Math.abs(v.currentTime/v.duration-0.75)<0.04));
    }
  }
});

test('Автозапуск видео при запрете звука сохраняет возможность включить его вручную', async t=>{
  const {offline}=await startDemo(t);
  await offline.evaluate(()=>{
    const play=HTMLVideoElement.prototype.play;
    HTMLVideoElement.prototype.play=function() {
      if (!this.muted) return Promise.reject(new DOMException('Звук заблокирован', 'NotAllowedError'));
      return play.call(this);
    };
  });
  const row=categories.findIndex(c=>c.questions[0].id==='video');
  await control(offline,'card-'+row+'-0').click();
  await offline.waitForFunction(()=>document.querySelector('video')?.currentTime>0);
  const video=offline.locator('video');
  assert(await video.evaluate(el=>el.muted));
  await offline.getByRole('button',{name:'Включить звук фрагмента'}).click();
  assert(await video.evaluate(el=>!el.muted && !el.paused));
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
      const tv=frame.locator('.television');
      assert(await tv.locator('.tuner').isVisible(),q.id+' — видна панель телевизора');
      const video=tv.locator('video');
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
  for(const page of [offline,host,player]) await control(page,'frame-timer').click();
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
    const phoneTimer=await player.locator('#progress').boundingBox();
    const caption=await player.locator('.caption').boundingBox();
    assert(phoneTimer.x>mobile.x+mobile.width/2 && phoneTimer.y+phoneTimer.height<=caption.y+caption.height,
      'На телефоне таймер справа в строке категории');
    if(!positions.has(player)) positions.set(player,mobile);
    assert.deepEqual(mobile,positions.get(player),q.id+' — размер окна на телефоне');
    const before=await Promise.all(screens.map(async page=>{
      await control(page,'reveal').waitFor();
      const box=await checkWindow(page,q,false);
      const timer=await page.getByRole('timer').boundingBox();
      assert(timer.x>box.x+box.width && timer.y>=box.y && timer.y+timer.height<=box.y+box.height,
        'На большом экране таймер справа от окна вопроса');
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
      const bottom=await control(page,'show-answers').boundingBox();
      assert(bottom.y>=box.y+box.height+10,q.id+' — кнопка ответов под окном');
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
  for(const page of [host,player]) {
    assert.equal(await control(page,'frame-timer').getAttribute('aria-pressed'),'true');
    await control(page,'frame-timer').click();
  }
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
  for(const page of [host,player]) {
    const dial=page.locator('quiz-countdown');
    const box=await dial.boundingBox();
    assert.equal(box.width,box.height);
    assert(await dial.locator('.countdown-arc').isVisible());
    assert(await dial.locator('.ember').isVisible());
    assert.match(await dial.innerText(),/^\d+$/);
  }
  const reopened=await player.evaluate(()=>fetch('/api/play').then(res=>res.json()));
  assert.equal(reopened.question.deadline,state.question.deadline);
  await control(host,'frame-timer').click();
  assert.equal(await host.locator('.question-window .ember').count(),4);
  assert(await host.locator('quiz-countdown').isHidden());
  assert(await player.locator('#progress .ember').isVisible());
  const switched=await host.evaluate(()=>fetch('/api/host').then(res=>res.json()));
  assert.equal(switched.question.deadline,state.question.deadline);
  await control(host,'reveal').click();
  await player.locator('.answer h2').waitFor();
  assert.equal(await host.locator('quiz-frame-track').count(),0);
});

test('Четыре огня расходятся от ромбов, оставляют серую рамку и сохраняют прогресс',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true});
  await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  await page.goto(pathToFileURL(join(__dirname,'../index.html')).href);
  const toggle=control(page,'frame-timer');
  const sparks=page.locator('quiz-frame-track .ember');
  const frame=page.locator('.question-window');
  const border=()=>frame.evaluate(el=>getComputedStyle(el).borderTopColor);
  const dial=page.locator('quiz-countdown');
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');
  await control(page,'board').click();
  await control(page,'card-1-2').click();
  assert(await dial.isHidden());
  assert.equal(await toggle.getAttribute('title'),'Показать цифровой таймер');
  assert.equal(await sparks.count(),4);
  assert(await sparks.first().isVisible());
  const gray=await border();
  assert.equal(gray,'rgb(107, 117, 129)');

  async function checkPositions(time,expected) {
    const positions=await sparks.evaluateAll((elements,ms)=>{
      const frame=document.querySelector('.question-window').getBoundingClientRect();
      return elements.map(el=>{
        const line=el.parentElement.querySelector('path');
        for(const animation of [...el.getAnimations(),...line.getAnimations()]) {
          animation.pause();
          animation.currentTime=ms;
        }
        const box=el.getBoundingClientRect();
        return [box.x+box.width/2-frame.x,box.y+box.height/2-frame.y,parseFloat(getComputedStyle(line).strokeDashoffset)];
      });
    },time);
    const {width,height}=await frame.boundingBox();
    for(const [i,[x,y]] of expected.entries()) {
      assert(Math.abs(positions[i][2]+time/29000)<.001,'Доля сгоревшей линии совпадает с отсчётом');
      assert(Math.abs(positions[i][0]-width*x)<1 && Math.abs(positions[i][1]-height*y)<1,
        `Огонь ${i} на ${time} мс — ${positions[i]}, ожидалось ${width*x},${height*y}`);
    }
  }
  for(const [width,height] of [[1440,900],[375,667]]) {
    await page.setViewportSize({width,height});
    await page.waitForFunction(()=>{
      const line=document.querySelector('quiz-frame-track path');
      return line.hasAttribute('d') && Math.abs(line.getPointAtLength(0).x*2-line.ownerSVGElement.getBoundingClientRect().width)<1;
    });
    await checkPositions(0,[[.5,0],[.5,0],[.5,1],[.5,1]]);
    const dx=await frame.locator('path').first().evaluate(line=>line.getTotalLength()/2/line.ownerSVGElement.getBoundingClientRect().width);
    await checkPositions(14500,[[.5+dx,0],[.5-dx,0],[.5+dx,1],[.5-dx,1]]);
    await checkPositions(29000,[[1,.5],[0,.5],[1,.5],[0,.5]]);
  }
  await page.clock.fastForward(10000);
  await toggle.click();
  assert.equal(await sparks.count(),0);
  assert.notEqual(await border(),gray);
  assert(await dial.isVisible());
  assert.equal(await dial.innerText(),'19');
  assert.equal(await toggle.getAttribute('title'),'Показать таймер по рамке вопроса');
  assert(await dial.locator('.ember').isVisible());
  await toggle.click();
  for(const reload of [false,true]) {
    if(reload) await page.reload();
    assert.equal(await toggle.getAttribute('aria-pressed'),'true');
    assert(await dial.isHidden());
    assert(await sparks.first().isVisible());
    assert.equal(await sparks.first().evaluate(el=>el.getAnimations()[0].effect.getTiming().delay),-10000);
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await sparks.first().evaluate(el=>el.getAnimations({subtree:true}).length),0);
  await page.clock.fastForward(19000);
  assert.equal(await sparks.count(),0);
  assert.equal(await border(),gray);
  assert(await page.getByText('Время вышло',{exact:true}).isVisible());
});

test('Офлайн при настройке 30 секунд отсчёт начинается с 29 и заканчивается через 29 секунд',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  await page.goto(pathToFileURL(join(__dirname,'../index.html')).href);
  await control(page,'frame-timer').click();
  await control(page,'board').click();
  await control(page,'card-0-0').click();
  const dial=page.getByRole('timer');
  assert.equal(await dial.innerText(),'29');
  await page.clock.fastForward(10000);
  await page.reload();
  assert.equal(await dial.innerText(),'19');
  await page.clock.fastForward(18999);
  assert.equal(await dial.innerText(),'1');
  await page.clock.fastForward(1);
  assert(await page.getByText('Время вышло',{exact:true}).isVisible());
});

test('Бенгальский огонь отсчитывает последние секунды и возвращается к началу круга',async t=>{
  const browser=await chromium.launch({channel:'chrome'});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  await page.goto(pathToFileURL(join(__dirname,'../timers.html')).href);
  const sample=page.locator('#sparkler');
  const dial=sample.getByRole('timer');
  const roll=dial.locator('.countdown-time span');
  assert.equal(await dial.innerText(),'29');
  await page.clock.fastForward(1000);
  assert.equal(await dial.innerText(),'28');
  assert.equal(await roll.innerText(),'8');
  assert.equal(await roll.getAttribute('data-previous'),'9');
  assert.equal(await roll.evaluate(el=>getComputedStyle(el).animationName),'roll-seconds');
  await page.clock.fastForward(18000);
  assert.equal(await dial.innerText(),'10');
  await page.clock.fastForward(1000);
  assert.equal(await dial.innerText(),'9');
  assert.equal(await roll.getAttribute('data-previous'),'10');
  await sample.locator('[data-tid=last-five]').click();
  assert.equal(await dial.innerText(),'5');
  assert(await dial.evaluate(el=>el.classList.contains('last-seconds')));
  await page.clock.fastForward(1000);
  assert.equal(await dial.innerText(),'4');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.fastForward(1000);
  assert.equal(await dial.innerText(),'3');
  assert.equal(await roll.evaluate(el=>getComputedStyle(el).animationName),'none');
  await page.clock.fastForward(3000);
  assert.equal(await dial.innerText(),'0');
  assert(await dial.locator('.ember').isHidden());
  await sample.locator('[data-tid=start]').click();
  assert.equal(await dial.innerText(),'29');
  assert(await dial.locator('.ember').isVisible());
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
