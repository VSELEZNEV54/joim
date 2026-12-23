/* home: видео первого экрана стоит в разметке и стартует само. Лента «JOIM в деле» и окно ролика: reels.js, квиз: quiz.js.
   При «уменьшить движение», экономии трафика и медленной сети ролик не играет: остается его первый кадр. */
(function () {
  'use strict';
  const v = document.querySelector('[data-hero-video]');
  if (!v) return;
  const conn = navigator.connection || {};
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || conn.saveData || /2g/.test(conn.effectiveType || '')) {
    v.pause();
    v.remove(); // вместе с роликом снимается и загрузка файла
    return;
  }
  // iOS в режиме энергосбережения не запускает ролик по атрибуту: пробуем сами
  v.muted = true;
  const play = () => { const p = v.play(); if (p && p.catch) p.catch(() => {}); };
  if (v.paused) play();
  document.addEventListener('visibilitychange', () => { if (!document.hidden && v.paused) play(); });
})();
