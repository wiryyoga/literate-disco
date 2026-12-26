// Premier · кабинет разработчика: Ядро в правом верхнем углу, без движения (редизайн, шаг 7).
// Сцена грузится в свободное время после load; разделы кабинета её не ждут.
(() => {
  'use strict';
  function place() {
    if (!window.Core || typeof Core.pose !== 'function') return;
    const W = innerWidth, H = innerHeight;
    if (W >= 1024) Core.pose({ x: W * 0.88, y: H * 0.16, r: Math.min(W, H) * 0.26, gain: 0.8 });
    else Core.pose({ x: W * 0.92, y: H * 0.05, r: Math.min(W, H) * 0.22, gain: 0.7 });
  }
  const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 1500 }) : setTimeout(fn, 300));
  addEventListener('load', () => idle(() => {
    const s = document.createElement('script');
    s.src = '/core/core-scene.js?v=5';
    s.onload = () => { place(); addEventListener('resize', place); };
    document.body.appendChild(s);
  }));
})();
