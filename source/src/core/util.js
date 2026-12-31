'use strict';
/* =====================================================================
   UTIL — DOM/математика/анимационные примитивы. Без зависимостей, грузится первым.
   ===================================================================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];
const fmt = (n) => (typeof I18n !== 'undefined' ? I18n.num(n) : Math.round(n).toLocaleString('ru-RU').replace(/,/g, ' '));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const easeInOut = (t) => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/* iOS Safari зумит щипком страницу, даже при user-scalable=no (с iOS 10 это
   игнорируется). Жесты зума отменяем на уровне документа: игрок не должен
   случайно увеличить интерфейс посреди розыгрыша. Вызывается из boot(). */
function blockPinchZoom(doc) {
  if (!doc || typeof doc.addEventListener !== 'function') return false;
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) doc.addEventListener(type, (e) => e.preventDefault(), { passive: false });
  return true;
}
