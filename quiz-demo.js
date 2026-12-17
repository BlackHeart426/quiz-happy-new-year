const demoTopics = [
  { title: 'Зимняя почта', cards: [
    { title: 'Кому дети пишут письма с желаниями?', prompt: 'Этот зимний волшебник получает почту в Великом Устюге.', answer: 'Деду Морозу' },
    { title: 'Что это за послание?', prompt: 'На одной стороне — зимний пейзаж, на другой — адрес и пожелание.', answer: 'Новогодняя открытка', media: 'image' },
    { title: 'Как называется этот след на конверте?', prompt: 'По оттиску на почтовой марке можно узнать дату отправления письма.', answer: 'Почтовый штемпель' }
  ] },
  { title: 'Песни по ТЗ', cards: [
    { title: 'Как называется песня о зимней поездке?', prompt: 'Одна лошадь везёт открытые сани, и всю дорогу звенят колокольчики.', answer: 'Jingle Bells', media: 'audio' },
    { title: 'Угадайте песню по описанию героини', prompt: 'Она родилась в лесу и носила наряд одного цвета зимой и летом.', answer: '«В лесу родилась ёлочка»' },
    { title: 'Как зовут трёх коней из песни?', prompt: 'Три белых коня уносят героя песни в снежную даль.', answer: 'Декабрь, январь и февраль' }
  ] },
  { title: 'Традиции', cards: [
    { title: 'Какое время покажут часы?', prompt: 'Наступил первый миг нового года.', answer: 'Полночь — 00:00', media: 'video' },
    { title: 'Какой фрукт спрятан в новогоднем подарке?', prompt: 'Этот оранжевый цитрус легко разделить на дольки.', answer: 'Мандарин' },
    { title: 'Как называется это ёлочное украшение?', prompt: 'Длинная пушистая лента из блестящих нитей.', answer: 'Мишура' }
  ] }
];
const demoMedia = {
  image: { type: 'image', src: 'media/winter-post.jpg', label: 'Новогодняя открытка с заснеженным деревянным домиком' },
  audio: { type: 'audio', src: 'media/jingle-bells.wav', label: 'Мелодия Jingle Bells' },
  video: { type: 'video', src: 'media/midnight.mp4', label: 'Новогодние часы' }
};
for (const [r, topic] of demoTopics.entries()) {
  topic.cards = topic.cards.map((card, c) => ({
    ...card, id: r + '-' + c, points: (c + 1) * 100, media: card.media ? [demoMedia[card.media]] : []
  }));
}
globalThis.demoPack = { title: 'Почта Деда Мороза', rounds: [{ title: 'Новогодняя почта', topics: demoTopics }] };
