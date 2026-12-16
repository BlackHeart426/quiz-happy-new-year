class QuizSparkler extends HTMLElement {
  connectedCallback() {
    if (this.childElementCount) return;
    const sparks = document.createDocumentFragment();
    for (let i = 0; i < 44; i++) {
      const spark = document.createElement('span');
      const distance = 6 + 32 * Math.random() ** 1.5;
      const cycle = 340 + Math.random() * 540;
      // У каждой искры свой ритм, чтобы вспышки не складывались в ровные лучи.
      spark.style.setProperty('--angle', Math.random() * 360 + 'deg');
      spark.style.setProperty('--flight', distance + 'px');
      spark.style.setProperty('--tail', 2 + distance * .23 + 'px');
      spark.style.setProperty('--fall', distance * .22 + 'px');
      spark.style.setProperty('--cycle', cycle + 'ms');
      spark.style.setProperty('--phase', -Math.random() * cycle + 'ms');
      if (distance > 25 && i % 3 === 0) spark.className = 'forked';
      sparks.append(spark);
    }
    this.append(sparks);
  }
}
customElements.define('quiz-sparkler', QuizSparkler);
