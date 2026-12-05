(() => {
  'use strict';

  // ---------------------------
  // Storage (local now, sync later)
  // ---------------------------
  const STORAGE_KEY = 'shopping-list-app.v1';
  const DEFAULT_LIST_ID = 'default';

  /** @typedef {'to_buy'|'in_cart'|'done'} ItemStatus */
  /** @typedef {{id:string, name:string, status:ItemStatus, listId:string, createdAt:string, updatedAt:string}} ShoppingItem */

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
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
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
  // State
  // ---------------------------
  let state = loadState();

  // ---------------------------
  // DOM
  // ---------------------------
  const APP_VERSION = '10';
  const itemInput = document.getElementById('itemInput');
  const addBtn = document.getElementById('addBtn');
  const voiceBtn = document.getElementById('voiceBtn');
  const voiceBtnText = document.getElementById('voiceBtnText');
  const voiceStatus = document.getElementById('voiceStatus');
  const clearDoneBtn = document.getElementById('clearDoneBtn');
  const appVersion = document.getElementById('appVersion');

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

  // ---------------------------
  // Actions
  // ---------------------------
  function addItemsFromText(text, source) {
    const names = parseItemsFromText(text);
    if (!names.length) return 0;

    const existing = new Set(
      state.items
        .filter((i) => i.status !== 'done')
        .map((i) => i.name.toLocaleLowerCase('ru'))
    );

    const timestamp = nowIso();
    let added = 0;

    for (const name of names) {
      const key = name.toLocaleLowerCase('ru');
      if (existing.has(key)) continue;
      state.items.unshift({
        id: uid(),
        name,
        status: 'to_buy',
        listId: DEFAULT_LIST_ID,
        createdAt: timestamp,
        updatedAt: timestamp,
        source: source || 'manual'
      });
      existing.add(key);
      added += 1;
    }

    if (added > 0) {
      saveState();
      render();
    }
    return added;
  }

  function setStatus(id, status) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    item.status = status;
    item.updatedAt = nowIso();
    saveState();
    render();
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

  function deleteItem(id) {
    const before = state.items.length;
    state.items = state.items.filter((i) => i.id !== id);
    if (state.items.length !== before) {
      saveState();
      render();
    }
  }

  function clearDone() {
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
  function handleAddFromInput() {
    const value = normalizeName(itemInput.value);
    if (!value) {
      itemInput.focus();
      return;
    }
    const added = addItemsFromText(value, 'manual');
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
        const added = addItemsFromText(finalTranscript, 'voice');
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
  if (appVersion) appVersion.textContent = APP_VERSION;
  initVoice();
  render();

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
