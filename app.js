(() => {
  'use strict';

  // ---------------------------
  // Config
  // ---------------------------
  const STORAGE_KEY = 'shopping-list-app.v1';
  const FAMILY_CODE_KEY = 'shopping-list-app.familyCode';
  const DEFAULT_LIST_ID = 'default';
  const SUPABASE_URL = 'https://vkzjihqgttqxjkxrgeca.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_zgP9x0kbL09aYee370WU2w_AES3-yJ5';
  const SHOPPING_TABLE = 'shopping_items';
  const APP_VERSION = '12';

  /** @typedef {'to_buy'|'in_cart'|'done'} ItemStatus */
  /** @typedef {{id:string, name:string, status:ItemStatus, listId:string, createdAt:string, updatedAt:string}} ShoppingItem */

  // ---------------------------
  // Storage (local mode)
  // ---------------------------
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { version: 1, lists: [{ id: DEFAULT_LIST_ID, name: 'Покупки' }], items: [] };
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.items)) throw new Error('Invalid state');
      return {
        version: 1,
        lists: Array.isArray(parsed.lists) && parsed.lists.length ? parsed.lists : [{ id: DEFAULT_LIST_ID, name: 'Покупки' }],
        items: parsed.items.filter(isValidItem)
      };
    } catch {
      return { version: 1, lists: [{ id: DEFAULT_LIST_ID, name: 'Покупки' }], items: [] };
    }
  }

  function isValidItem(item) {
    return item && typeof item === 'object'
      && typeof item.id === 'string'
      && typeof item.name === 'string'
      && ['to_buy', 'in_cart', 'done'].includes(item.status);
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(localState));
  }

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  // ---------------------------
  // Family code
  // ---------------------------
  function normalizeFamilyCode(value) {
    const code = String(value == null ? '' : value).replace(/\s+/g, '').trim();
    return /^[A-Za-z0-9_-]{1,64}$/.test(code) ? code : '';
  }

  function loadStoredFamilyCode() {
    try {
      const raw = localStorage.getItem(FAMILY_CODE_KEY);
      const code = normalizeFamilyCode(raw);
      if (raw && !code) localStorage.removeItem(FAMILY_CODE_KEY);
      return code;
    } catch {
      return '';
    }
  }

  function readFamilyCodeFromUrl() {
    try {
      const url = new URL(window.location.href);
      const raw = url.searchParams.get('family');
      if (!raw) return '';
      const code = normalizeFamilyCode(raw);
      if (!code) {
        setFamilyStatus('Некорректный семейный код в ссылке.', 'error');
        return '';
      }
      localStorage.setItem(FAMILY_CODE_KEY, code);
      url.searchParams.delete('family');
      try {
        window.history.replaceState(null, '', url.toString());
      } catch {
        // file:// и некоторые встроенные браузеры запрещают менять историю — код всё равно применён.
      }
      return code;
    } catch {
      return '';
    }
  }

  // ---------------------------
  // Supabase
  // ---------------------------
  let supabaseClient = null;
  try {
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false }
      });
    }
  } catch (err) {
    console.warn('Supabase init failed:', err);
  }

  let familyCode = '';
  let familyChannel = null;
  let remoteLoadToken = 0;

  function isRemoteMode() {
    return Boolean(familyCode && supabaseClient);
  }

  function isColumnError(error) {
    if (!error) return false;
    return error.code === 'PGRST204' || /column|schema cache/i.test(String(error.message || ''));
  }

  function rowToItem(row) {
    const createdAt = row.created_at || row.createdAt || nowIso();
    return {
      id: String(row.id),
      name: String(row.name || ''),
      status: ['to_buy', 'in_cart', 'done'].includes(row.status) ? row.status : 'to_buy',
      listId: row.list_id || row.listId || DEFAULT_LIST_ID,
      createdAt,
      updatedAt: row.updated_at || row.updatedAt || createdAt,
      source: row.source || 'manual'
    };
  }

  function reportRemoteError(error, context) {
    const message = error && error.message ? error.message : String(error || 'Unknown error');
    setFamilyStatus('Ошибка Supabase (' + context + '): ' + message, 'error');
  }

  async function loadRemoteItems() {
    if (!isRemoteMode()) return;
    const token = ++remoteLoadToken;
    const result = await supabaseClient
      .from(SHOPPING_TABLE)
      .select('*')
      .eq('family_code', familyCode);

    if (token !== remoteLoadToken) return;
    if (result.error) {
      reportRemoteError(result.error, 'загрузка');
      return;
    }

    remoteItems = (result.data || [])
      .map(rowToItem)
      .filter((item) => item.name)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    state.items = remoteItems;
    render();
    if (Date.now() > familyStatusHoldUntil) {
      setFamilyStatus('Семейный список загружен: товаров ' + remoteItems.length + '.', '');
    }
  }

  async function remoteInsert(items) {
    if (!isRemoteMode() || !items.length) return true;
    const timestamp = nowIso();

    let result = await supabaseClient.from(SHOPPING_TABLE).insert(items.map((item) => ({
      id: item.id,
      name: item.name,
      status: item.status,
      family_code: familyCode,
      list_id: item.listId || DEFAULT_LIST_ID,
      created_at: item.createdAt || timestamp,
      updated_at: item.updatedAt || timestamp,
      source: item.source || 'manual'
    })));

    if (isColumnError(result.error)) {
      result = await supabaseClient.from(SHOPPING_TABLE).insert(items.map((item) => ({
        id: item.id,
        name: item.name,
        status: item.status,
        family_code: familyCode
      })));
    }

    if (isColumnError(result.error)) {
      result = await supabaseClient.from(SHOPPING_TABLE).insert(items.map((item) => ({
        name: item.name,
        status: item.status,
        family_code: familyCode
      })));
    }

    if (result.error) {
      reportRemoteError(result.error, 'добавление');
      return false;
    }
    return true;
  }

  async function remoteSetStatus(id, status) {
    if (!isRemoteMode()) return true;

    let result = await supabaseClient
      .from(SHOPPING_TABLE)
      .update({ status, updated_at: nowIso() })
      .eq('id', id)
      .eq('family_code', familyCode);

    if (isColumnError(result.error)) {
      result = await supabaseClient
        .from(SHOPPING_TABLE)
        .update({ status })
        .eq('id', id)
        .eq('family_code', familyCode);
    }

    if (result.error) {
      reportRemoteError(result.error, 'изменение статуса');
      return false;
    }
    return true;
  }

  async function remoteDelete(ids) {
    if (!isRemoteMode() || !ids.length) return true;
    const result = await supabaseClient
      .from(SHOPPING_TABLE)
      .delete()
      .in('id', ids)
      .eq('family_code', familyCode);

    if (result.error) {
      reportRemoteError(result.error, 'удаление');
      return false;
    }
    return true;
  }

  async function remoteClearDone() {
    if (!isRemoteMode()) return true;
    const result = await supabaseClient
      .from(SHOPPING_TABLE)
      .delete()
      .eq('family_code', familyCode)
      .eq('status', 'done');

    if (result.error) {
      reportRemoteError(result.error, 'очистка купленных');
      return false;
    }
    return true;
  }

  function unsubscribeRealtime() {
    if (familyChannel && supabaseClient) {
      try { supabaseClient.removeChannel(familyChannel); } catch { /* ignore */ }
    }
    familyChannel = null;
  }

  function subscribeRealtime() {
    unsubscribeRealtime();
    if (!isRemoteMode()) return;

    try {
      familyChannel = supabaseClient
        .channel('shopping_items:' + familyCode)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: SHOPPING_TABLE, filter: 'family_code=eq.' + familyCode },
          () => { loadRemoteItems(); }
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            setFamilyStatus('Realtime включён: изменения семьи появятся без перезагрузки.', '');
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            setFamilyStatus('Realtime недоступен. Проверьте публикацию таблицы shopping_items.', 'error');
          }
        });
    } catch (err) {
      setFamilyStatus('Не удалось включить Realtime: ' + err.message, 'error');
    }
  }

  // ---------------------------
  // State
  // ---------------------------
  const localState = loadState();
  let remoteItems = [];
  let state = localState;

  // ---------------------------
  // DOM
  // ---------------------------
  const itemInput = document.getElementById('itemInput');
  const addBtn = document.getElementById('addBtn');
  const voiceBtn = document.getElementById('voiceBtn');
  const voiceBtnText = document.getElementById('voiceBtnText');
  const voiceStatus = document.getElementById('voiceStatus');
  const clearDoneBtn = document.getElementById('clearDoneBtn');
  const appVersion = document.getElementById('appVersion');

  const familyCodeInput = document.getElementById('familyCodeInput');
  const familyJoinBtn = document.getElementById('familyJoinBtn');
  const familyCopyBtn = document.getElementById('familyCopyBtn');
  const familyExitBtn = document.getElementById('familyExitBtn');
  const familyMode = document.getElementById('familyMode');
  const familyStatus = document.getElementById('familyStatus');

  const toBuyList = document.getElementById('toBuyList');
  const inCartList = document.getElementById('inCartList');
  const doneList = document.getElementById('doneList');

  const emptyToBuy = document.getElementById('emptyToBuy');
  const emptyInCart = document.getElementById('emptyInCart');
  const emptyDone = document.getElementById('emptyDone');

  const statToBuy = document.getElementById('statToBuy');
  const statInCart = document.getElementById('statInCart');
  const statDone = document.getElementById('statDone');
  const pillToBuy = document.getElementById('pillToBuy');
  const pillInCart = document.getElementById('pillInCart');
  const pillDone = document.getElementById('pillDone');
  const itemsCount = document.getElementById('itemsCount');

  // ---------------------------
  // Helpers
  // ---------------------------
  function normalizeName(name) {
    return name.replace(/\s+/g, ' ').trim();
  }

  function parseItemsFromText(text) {
    return text
      .split(/[\n,;.!?]+|\s+и\s+|\s+а также\s+/i)
      .map(normalizeName)
      .filter(Boolean)
      .filter((name) => name.length <= 120);
  }

  function formatTime(iso) {
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function setVoiceStatus(message, type) {
    voiceStatus.textContent = message;
    voiceStatus.className = 'status' + (type ? ' ' + type : '');
  }

  let familyStatusHoldUntil = 0;

  function setFamilyStatus(message, type, holdMs) {
    if (holdMs) familyStatusHoldUntil = Date.now() + holdMs;
    if (!familyStatus) return;
    familyStatus.textContent = message;
    familyStatus.className = 'family-status' + (type ? ' ' + type : '');
  }

  function pluralizeItems(n) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return n + ' товар';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return n + ' товара';
    return n + ' товаров';
  }

  function activeItems() {
    return state.items.filter((i) => i.status !== 'done');
  }

  function updateFamilyUI() {
    if (familyCodeInput) familyCodeInput.value = familyCode;
    const online = isRemoteMode();
    if (familyMode) {
      familyMode.textContent = online ? 'Семейная синхронизация' : 'Локальный режим';
      familyMode.classList.toggle('online', online);
    }
    if (familyCopyBtn) familyCopyBtn.disabled = !online;
    if (familyExitBtn) familyExitBtn.hidden = !online;
  }

  function switchToLocal(message) {
    unsubscribeRealtime();
    familyCode = '';
    try { localStorage.removeItem(FAMILY_CODE_KEY); } catch { /* ignore */ }
    remoteItems = [];
    state = localState;
    updateFamilyUI();
    render();
    setFamilyStatus(message || 'Локальный режим: данные только на этом устройстве.', '');
  }

  async function activateFamily(rawCode) {
    const code = normalizeFamilyCode(rawCode);
    if (!code) {
      setFamilyStatus('Код может содержать только латинские буквы, цифры, «-» и «_» (до 64 символов).', 'error');
      return;
    }
    if (!supabaseClient) {
      setFamilyStatus('Supabase SDK не загружен. Включён локальный режим.', 'error');
      return;
    }

    familyCode = code;
    try { localStorage.setItem(FAMILY_CODE_KEY, code); } catch { /* ignore */ }
    remoteItems = [];
    state = { version: 1, lists: localState.lists, items: remoteItems };
    updateFamilyUI();
    render();
    setFamilyStatus('Подключение к семейному списку...', 'active');

    await loadRemoteItems();
    subscribeRealtime();
  }

  function legacyCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.contentEditable = 'true';
    area.readOnly = false;
    area.style.position = 'fixed';
    area.style.top = '0';
    area.style.left = '0';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, area.value.length);

    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    document.body.removeChild(area);
    return copied;
  }

  async function copyFamilyLink() {
    if (!familyCode) return;
    const url = new URL(window.location.href);
    url.searchParams.set('family', familyCode);
    const link = url.toString();

    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(link);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) copied = legacyCopy(link);

    if (copied) {
      setFamilyStatus('Ссылка для семьи скопирована: ' + link, '', 5000);
    } else {
      setFamilyStatus('Не удалось скопировать автоматически. Ссылка: ' + link, 'error', 8000);
    }
  }

  // ---------------------------
  // Actions
  // ---------------------------
  async function addItemsFromText(text, source) {
    const names = parseItemsFromText(text);
    if (!names.length) return 0;

    const existing = new Set(
      state.items
        .filter((i) => i.status !== 'done')
        .map((i) => i.name.toLocaleLowerCase('ru'))
    );

    const timestamp = nowIso();
    const created = [];

    for (const name of names) {
      const key = name.toLocaleLowerCase('ru');
      if (existing.has(key)) continue;
      const item = {
        id: uid(),
        name,
        status: 'to_buy',
        listId: DEFAULT_LIST_ID,
        createdAt: timestamp,
        updatedAt: timestamp,
        source: source || 'manual'
      };
      if (isRemoteMode()) remoteItems.unshift(item);
      else state.items.unshift(item);
      existing.add(key);
      created.push(item);
    }

    if (created.length) {
      if (isRemoteMode()) {
        state.items = remoteItems;
        render();
        if (await remoteInsert(created)) {
          await loadRemoteItems();
        } else {
          const ids = new Set(created.map((item) => item.id));
          remoteItems = remoteItems.filter((item) => !ids.has(item.id));
          state.items = remoteItems;
          render();
        }
      } else {
        saveState();
        render();
      }
    }
    return created.length;
  }

  async function setStatus(id, status) {
    const item = state.items.find((i) => i.id === id);
    if (!item || item.status === status) return;

    const previousStatus = item.status;
    const previousUpdatedAt = item.updatedAt;
    item.status = status;
    item.updatedAt = nowIso();

    if (isRemoteMode()) {
      state.items = remoteItems;
      render();
      if (await remoteSetStatus(id, status)) {
        await loadRemoteItems();
      } else {
        item.status = previousStatus;
        item.updatedAt = previousUpdatedAt;
        state.items = remoteItems;
        render();
      }
    } else {
      saveState();
      render();
    }
  }

  function toggleCart(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    if (item.status === 'to_buy') setStatus(id, 'in_cart');
    else if (item.status === 'in_cart') setStatus(id, 'to_buy');
  }

  function toggleDone(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    setStatus(id, item.status === 'done' ? 'to_buy' : 'done');
  }

  async function deleteItem(id) {
    const before = state.items.length;
    if (isRemoteMode()) {
      const index = remoteItems.findIndex((i) => i.id === id);
      if (index < 0) return;
      const [removed] = remoteItems.splice(index, 1);
      state.items = remoteItems;
      render();
      if (await remoteDelete([id])) {
        await loadRemoteItems();
      } else {
        remoteItems.splice(index, 0, removed);
        state.items = remoteItems;
        render();
      }
      return;
    }

    state.items = state.items.filter((i) => i.id !== id);
    if (state.items.length !== before) {
      saveState();
      render();
    }
  }

  async function clearDone() {
    if (isRemoteMode()) {
      if (!doneIds.length) {
        setVoiceStatus('Нет купленных товаров для удаления.', '');
        return;
      }
      const removed = remoteItems.filter((i) => i.status === 'done');
      remoteItems = remoteItems.filter((i) => i.status !== 'done');
      state.items = remoteItems;
      render();
      if (await remoteClearDone()) {
        await loadRemoteItems();
        setVoiceStatus('Купленные товары убраны из семейного списка.', '');
      } else {
        remoteItems = removed.concat(remoteItems);
        state.items = remoteItems;
        render();
        setVoiceStatus('Не удалось убрать купленные товары. Смотрите статус семейной синхронизации.', 'error');
      }
      return;
    }

    const before = state.items.length;
    state.items = state.items.filter((i) => i.status !== 'done');
    if (state.items.length !== before) {
      saveState();
      render();
      setVoiceStatus('Купленные товары убраны из списка.', '');
    } else {
      setVoiceStatus('Нет купленных товаров для удаления.', '');
    }
  }

  // ---------------------------
  // Render
  // ---------------------------
  function createItemElement(item) {
    const li = document.createElement('li');
    li.className = 'item ' + (item.status === 'in_cart' ? 'in-cart' : item.status === 'done' ? 'done' : '');
    li.dataset.id = item.id;

    const main = document.createElement('div');
    main.className = 'item-main';

    const name = document.createElement('span');
    name.className = 'item-name';
    name.textContent = item.name;

    const meta = document.createElement('span');
    meta.className = 'item-meta';
    const statusLabel = item.status === 'to_buy' ? 'Нужно купить' : item.status === 'in_cart' ? 'В корзине' : 'Куплено';
    const time = formatTime(item.updatedAt || item.createdAt);
    meta.textContent = time ? statusLabel + ' • ' + time : statusLabel;

    main.appendChild(name);
    main.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'item-actions';

    if (item.status !== 'done') {
      const cartBtn = document.createElement('button');
      cartBtn.type = 'button';
      cartBtn.className = 'icon-btn cart-btn' + (item.status === 'in_cart' ? ' active' : '');
      cartBtn.dataset.action = 'cart';
      cartBtn.dataset.id = item.id;
      cartBtn.textContent = item.status === 'in_cart' ? 'В корзине' : 'В корзину';
      cartBtn.setAttribute('aria-label', (item.status === 'in_cart' ? 'Убрать из корзины: ' : 'В корзину: ') + item.name);
      actions.appendChild(cartBtn);
    }

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'icon-btn done-btn';
    doneBtn.dataset.action = 'done';
    doneBtn.dataset.id = item.id;
    doneBtn.textContent = item.status === 'done' ? '↩' : '✓';
    doneBtn.title = item.status === 'done' ? 'Вернуть в список' : 'Отметить как куплено';
    doneBtn.setAttribute('aria-label', (item.status === 'done' ? 'Вернуть в список: ' : 'Отметить как куплено: ') + item.name);
    actions.appendChild(doneBtn);

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'icon-btn delete-btn';
    deleteBtn.dataset.action = 'delete';
    deleteBtn.dataset.id = item.id;
    deleteBtn.textContent = '✕';
    deleteBtn.title = 'Удалить';
    deleteBtn.setAttribute('aria-label', 'Удалить: ' + item.name);
    actions.appendChild(deleteBtn);

    li.appendChild(main);
    li.appendChild(actions);
    return li;
  }

  function renderList(container, emptyEl, items) {
    container.innerHTML = '';
    for (const item of items) {
      container.appendChild(createItemElement(item));
    }
    emptyEl.classList.toggle('show', items.length === 0);
  }

  function render() {
    const toBuy = state.items.filter((i) => i.status === 'to_buy');
    const inCart = state.items.filter((i) => i.status === 'in_cart');
    const done = state.items.filter((i) => i.status === 'done');

    renderList(toBuyList, emptyToBuy, toBuy);
    renderList(inCartList, emptyInCart, inCart);
    renderList(doneList, emptyDone, done);

    statToBuy.textContent = String(toBuy.length);
    statInCart.textContent = String(inCart.length);
    statDone.textContent = String(done.length);
    pillToBuy.textContent = String(toBuy.length);
    pillInCart.textContent = String(inCart.length);
    pillDone.textContent = String(done.length);

    const activeCount = toBuy.length + inCart.length;
    itemsCount.textContent = pluralizeItems(activeCount);
  }

  // ---------------------------
  // Manual input
  // ---------------------------
  async function handleAddFromInput() {
    const value = normalizeName(itemInput.value);
    if (!value) {
      itemInput.focus();
      return;
    }
    const added = await addItemsFromText(value, 'manual');
    if (added > 0) {
      itemInput.value = '';
      setVoiceStatus(added === 1 ? 'Товар добавлен в список.' : 'Добавлено товаров: ' + added + '.', '');
    } else {
      setVoiceStatus('Этот товар уже есть в активном списке.', '');
    }
    itemInput.focus();
  }

  addBtn.addEventListener('click', handleAddFromInput);
  itemInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddFromInput();
    }
  });

  // ---------------------------
  // List actions (event delegation)
  // ---------------------------
  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;
    const btn = target.closest('button[data-action]');
    if (!(btn instanceof HTMLElement)) return;

    const id = btn.dataset.id;
    const action = btn.dataset.action;
    if (!id || !action) return;

    if (action === 'cart') toggleCart(id);
    else if (action === 'done') toggleDone(id);
    else if (action === 'delete') deleteItem(id);
  });

  clearDoneBtn.addEventListener('click', clearDone);

  if (familyJoinBtn) familyJoinBtn.addEventListener('click', () => activateFamily(familyCodeInput.value));
  if (familyCodeInput) {
    familyCodeInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        activateFamily(familyCodeInput.value);
      }
    });
  }
  if (familyCopyBtn) familyCopyBtn.addEventListener('click', copyFamilyLink);
  if (familyExitBtn) familyExitBtn.addEventListener('click', () => switchToLocal());

  // ---------------------------
  // Voice input
  // ---------------------------
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let isListening = false;

  function updateVoiceButton() {
    voiceBtn.classList.toggle('listening', isListening);
    voiceBtn.setAttribute('aria-pressed', isListening ? 'true' : 'false');
    voiceBtnText.textContent = isListening ? 'Слушаю... (нажмите, чтобы остановить)' : 'Диктовать';
  }

  function initVoice() {
    if (!SpeechRecognition) {
      voiceBtn.addEventListener('click', () => {
        setVoiceStatus('Голосовой ввод не поддерживается в этом браузере. Попробуйте Chrome на Android или добавьте товары вручную.', 'error');
      });
      return;
    }

    recognition = new SpeechRecognition();
    recognition.lang = 'ru-RU';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      isListening = true;
      updateVoiceButton();
      setVoiceStatus('Слушаю... Назовите один или несколько товаров.', 'active');
    };

    recognition.onerror = (event) => {
      isListening = false;
      updateVoiceButton();
      const messages = {
        'not-allowed': 'Нет доступа к микрофону. Разрешите доступ к микрофону в браузере.',
        'service-not-allowed': 'Доступ к распознаванию речи запрещён настройками браузера.',
        'no-speech': 'Не удалось распознать речь. Попробуйте ещё раз.',
        'audio-capture': 'Микрофон не найден. Проверьте устройство.',
        'network': 'Ошибка сети при распознавании речи. Проверьте подключение к интернету.',
        'aborted': 'Диктовка остановлена.'
      };
      const msg = messages[event.error] || 'Ошибка голосового ввода: ' + event.error;
      setVoiceStatus(msg, event.error === 'aborted' ? '' : 'error');
    };

    recognition.onend = () => {
      isListening = false;
      updateVoiceButton();
    };

    recognition.onresult = (event) => {
      let finalTranscript = '';
      let interimTranscript = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0] ? result[0].transcript : '';
        if (result.isFinal) finalTranscript += transcript;
        else interimTranscript += transcript;
      }

      if (interimTranscript) {
        setVoiceStatus('Слышу: ' + interimTranscript, 'active');
      }

      if (finalTranscript) {
        addItemsFromText(finalTranscript, 'voice').then((added) => {
          if (added > 0) {
            setVoiceStatus('Распознано: "' + normalizeName(finalTranscript) + '". Добавлено товаров: ' + added + '.', '');
          } else {
            const cleaned = normalizeName(finalTranscript);
            if (cleaned) {
              setVoiceStatus('Распознано: "' + cleaned + '", но эти товары уже есть в списке.', '');
            } else {
              setVoiceStatus('Не удалось выделить названия товаров. Попробуйте ещё раз.', 'error');
            }
          }
        });
      }
    };

    voiceBtn.addEventListener('click', () => {
      if (!recognition) return;
      if (isListening) {
        try { recognition.stop(); } catch { /* ignore */ }
        return;
      }
      try {
        recognition.start();
      } catch (err) {
        // Sometimes start() throws if called in a bad state; recreate.
        try {
          recognition.stop();
        } catch { /* ignore */ }
        setVoiceStatus('Не удалось запустить диктовку. Нажмите ещё раз.', 'error');
      }
    });
  }

  // ---------------------------
  // Init
  // ---------------------------
  function init() {
    if (appVersion) appVersion.textContent = APP_VERSION;
    initVoice();

    const codeFromUrl = readFamilyCodeFromUrl();
    const code = codeFromUrl || loadStoredFamilyCode();
    if (code) {
      activateFamily(code);
    } else {
      updateFamilyUI();
      render();
    }
  }

  init();

  // ---------------------------
  // PWA: Service Worker
  // ---------------------------
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service worker registration failed:', err);
      });
    });
  }
})();
