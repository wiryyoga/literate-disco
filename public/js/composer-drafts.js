const composerDrafts = (() => {
  const memory = new Map();
  const scope = () => S.cur ? 'chat:' + S.cur : 'new:' + (S.proj || '');
  const key = (id) => 'premier:composer:' + ME.id + ':' + id;
  const input = $('q'), editing = $('editNotice');
  const english = document.documentElement.lang === 'en';
  let owner = null, editId = null, timer = 0;

  function forget(id) {
    memory.delete(id);
    try { sessionStorage.removeItem(key(id)); } catch {}
  }
  function saveDraft() {
    clearTimeout(timer);
    if (!owner) return true;
    const text = input.value;
    if (!text && !PEND.length && !PICK && !editId) { forget(owner); return true; }
    const draft = { text, files: PEND, pick: PICK, editId };
    memory.set(owner, draft);
    try {
      sessionStorage.setItem(key(owner), JSON.stringify({ ...draft, files: PEND.filter(file => !file.loading), missing: PEND.some(file => file.loading) }));
    } catch {
      try { sessionStorage.removeItem(key(owner)); sessionStorage.setItem(key(owner), JSON.stringify({ text, editId, missing: !!(PEND.length || PICK) })); } catch {}
      return false;
    }
    return true;
  }
  function paint() {
    editing.hidden = !editId;
    renderAtts(); renderPick(); grow(); renderSend();
  }
  function sync() {
    const next = scope();
    if (next === owner) return false;
    const initial = owner === null;
    if (!initial) { micStop(true); saveDraft(); }
    owner = next;
    let draft = memory.get(next);
    if (!draft) { try { draft = JSON.parse(sessionStorage.getItem(key(next))); } catch {} }
    input.value = draft?.text ?? (initial ? input.value : '');
    PEND = draft?.files || []; PICK = draft?.pick || null; editId = draft?.editId || null;
    if (draft?.missing) toast(english ? 'Some attachments could not be restored. Attach them again before sending.' : 'Не все вложения восстановлены. Прикрепите их заново перед отправкой.', 'warn');
    paint(); return true;
  }
  function occupied() { return !!(input.value.trim() || PEND.length || PICK || editId); }
  function protect() {
    if (!occupied()) return false;
    toast(english ? 'Send or clear your draft first.' : 'Сначала отправьте или очистите черновик.'); return true;
  }
  function edit(index) {
    const chat = cur(), message = chat?.msgs[index];
    if (!message || message.r !== 'u' || busyMap.has(chat.id) || protect()) return;
    micStop(true); editId = message.id; input.value = message.t;
    PEND = [...(message.files || []).map(file => ({ ...file, kind: 'file', id: uid() })), ...(message.images || []).map(url => ({ url, kind: 'img', id: uid() }))];
    PICK = message.pick || null; paint(); saveDraft(); input.focus();
  }
  function commitEdit(chat) {
    if (!editId) return true;
    const index = chat?.msgs.findIndex(message => message.id === editId && message.r === 'u') ?? -1;
    if (index < 0) { toast(english ? 'The original message no longer exists. Cancel the edit.' : 'Исходного сообщения уже нет. Отмените редактирование.', 'warn'); return false; }
    chat.msgs.splice(index); return true;
  }
  function sent() { clearTimeout(timer); forget(owner); owner = scope(); editId = null; editing.hidden = true; }
  $('cancelEdit').onclick = () => { micStop(true); editId = null; input.value = ''; PEND = []; PICK = null; paint(); saveDraft(); input.focus(); };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(saveDraft, 250); });
  window.addEventListener('pagehide', saveDraft);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveDraft(); });
  return { sync, edit, protect, commitEdit, sent, saveDraft };
})();
