'use strict';

// SSE с корректным flush: последний JSON не теряется, даже если нет финального \n.
// BIZ-14: поток, который закончился без [DONE] и без finish_reason, — обрыв, а не готовый ответ: после последнего события
// бросается ошибка с code 'stream_cut' (всё, что пришло до обрыва, вызывающий код уже получил). Проверку можно отключить
// для поставщика, который не присылает ни того, ни другого: STREAM_END_CHECK=off.
const END_CHECK = () => String(process.env.STREAM_END_CHECK || '').toLowerCase() !== 'off';

// Только отказ до начала чтения. Последнее тело ошибки нужно для upstreamError.
async function retryBeforeStream(response, attempt, signal) {
  if (signal.aborted || attempt >= 2 || response.status < 500 || response.status === 501 ||
      response.bodyUsed || response.body?.locked) return false;
  try { await response.body?.cancel(); } catch {}
  return !signal.aborted;
}

async function* events(response) {
  if (!response.body) throw new Error('API модели вернул пустой поток');
  const decoder = new TextDecoder();
  let buffer = '', done = false, finish = null;
  const calls = new Map();
  const parse = (line) => {
    line = line.trim();
    if (!line.startsWith('data:')) return null;
    const value = line.slice(5).trim();
    if (value === '[DONE]') { done = true; return null; }
    if (!value) return null;
    let event;
    try { event = JSON.parse(value); } catch { throw new Error('API модели вернул некорректный JSON в потоке'); }
    if (event.error) {
      // 2026-11-13: показываем причину от провайдера — раньше ошибка была «безликой»,
      // и нельзя было отличить timeout relay от реальной ошибки генерации.
      const em = typeof event.error === 'string' ? event.error
        : ((event.error && (event.error.message || event.error.msg)) || '');
      throw new Error('API модели сообщил ошибку генерации' + (em ? ': ' + String(em).slice(0, 300) : ''));
    }
    const choice = event.choices?.[0];
    if (choice?.finish_reason != null) finish = choice.finish_reason;
    for (const part of choice?.delta?.tool_calls || []) {
      const index = part.index ?? calls.size;
      const call = calls.get(index) || { name: '', args: '' };
      call.name += part.function?.name || '';
      call.args += part.function?.arguments || '';
      calls.set(index, call);
    }
    return event;
  };
  stream: for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    if (buffer.length > 4e6) throw new Error('Слишком большой фрагмент потока модели');
    const lines = buffer.split('\n'); buffer = lines.pop();
    for (const line of lines) {
      const event = parse(line);
      if (done) break stream;
      if (event) yield event;
    }
  }
  buffer += decoder.decode();
  if (!done && buffer.trim()) { const event = parse(buffer); if (event) yield event; }
  const cut = () => Object.assign(new Error('API модели оборвал поток: ответ не завершён'), { code: 'stream_cut' });
  if (!done && finish == null && END_CHECK()) throw cut();
  // Не исполняем даже первый инструмент, если оборвался следующий в той же пачке.
  for (const call of calls.values()) {
    if (!call.name || finish === 'length' || finish === 'content_filter') throw cut();
    try { JSON.parse(call.args || '{}'); } catch { throw cut(); }
  }
}

function timeoutMs() {
  const value = Number(process.env.MODEL_REQUEST_TIMEOUT_MS);
  return Number.isFinite(value) && value >= 1000 ? Math.min(1600000, Math.floor(value)) : 180000;
}
module.exports = { events, timeoutMs, retryBeforeStream };
