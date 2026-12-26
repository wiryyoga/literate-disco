function availableFreeModel() {
  return BILL && MODELS.find(m => m.free === true && !locked(m));
}

// Показываем доступный вариант, но не меняем модель и не отправляем черновик.
function openFreeModels() {
  const free = availableFreeModel();
  const option = free && $('menu').querySelector(`.opt[data-m="${CSS.escape(free.id)}"]`);
  if (!option) return false;
  $('menu').classList.add('open');
  // После штатной фокусировки текущей модели в 25-core-dialogs.
  queueMicrotask(() => {
    option.focus({ preventScroll: true });
    option.scrollIntoView({ block: 'nearest' });
  });
  return true;
}

function showModelStatus(el) {
  const en = document.documentElement.lang === 'en';
  const label = (ru, english) => en ? english : ru;
  const duration = ms => !Number.isFinite(ms) ? '—' : ms < 1000 ? ms + label(' мс', ' ms')
    : (ms / 1000).toLocaleString(en ? 'en-US' : 'ru-RU', { maximumFractionDigits: 1 }) + label(' с', 's');
  el.innerHTML = '<div class="mst" id="mstBox"><p class="pnote">' + label('Загружаем статус моделей…', 'Loading model status…') + '</p></div>';
  const box = $('mstBox');
  const row = x => {
    const model = MODELS.find(m => m.id === x.id);
    const access = model && locked(model) ? ` <span class="lockt">${esc(tierName(model))}</span>` : '';
    const probe = x.probe, stats = x.chats24h;
    const bad = probe && !probe.ok;
    const state = bad || x.live?.degraded ? 'bad' : probe ? 'ok' : 'na';
    const ping = !probe ? '—' : bad ? label('Ошибка', 'Failed') : duration(probe.ms);
    const time = probe?.at ? new Date(probe.at).toLocaleTimeString(en ? 'en-GB' : 'ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
    const note = !probe ? label('Ещё нет данных', 'No data yet') : (bad ? label('Проверка не пройдена', 'Check failed') : label('Пинг ', 'Ping ') + ping) + ' · ' + time;
    const daily = !stats?.n ? '—' : stats.n + ' · ' + stats.pct + label('% успех', '% successful') + (stats.firstMed ? ' · ' + duration(stats.firstMed) : '');
    return `<div class="mst-row ${state}"><div class="mst-name">${PremierLogos.html(x.logo ? x : model || x)}
      <div><b>${esc(x.name)}</b>${access}<small>${esc(note)}</small></div></div><div class="mst-cell">${ping}</div><div class="mst-cell">${esc(daily)}</div></div>`;
  };
  async function refresh() {
    if (document.hidden || !box.isConnected || !$('modal').classList.contains('on')) return;
    try {
      const response = await fetch('/api/models/status');
      const data = await response.json();
      if (!response.ok || !Array.isArray(data)) throw new Error();
      box.innerHTML = data.length ? `<div class="mst-head"><span>${label('Модель', 'Model')}</span><span>${label('Пинг', 'Ping')}</span><span>${label('Запросы за 24 ч', 'Last 24 hours')}</span></div>` +
        data.map(row).join('') + '<p class="mst-note">' + label('Пинг — проверка каждые 5 минут. За сутки показаны число запросов в чате, доля успешных и медианное время до первого слова.', 'Ping is checked every 5 minutes. Daily stats show chat requests, success rate and median time to first text.') + '</p>'
        : '<p class="pnote">' + label('Нет данных о моделях.', 'No model data yet.') + '</p>';
    } catch { box.textContent = label('Не удалось загрузить статус моделей', 'Could not load model status'); }
  }
  refresh();
  const timer = setInterval(refresh, 60000);
  const stop = () => {
    clearInterval(timer);
    observer.disconnect();
    document.removeEventListener('visibilitychange', refresh);
    $('modal').removeEventListener('core:beforeclose', stop);
  };
  const observer = new MutationObserver(() => { if (!box.isConnected) stop(); });
  observer.observe($('dbody'), { childList: true, subtree: true });
  $('modal').addEventListener('core:beforeclose', stop);
  document.addEventListener('visibilitychange', refresh);
}
