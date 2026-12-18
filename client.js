/**
 * Tappy — Daily Expense Tracker (Exact 1:1 Minimal Clean Dark UI & Logic)
 */

(function () {
  'use strict';

  const storage = new window.TappyStorage();

  const ui = {
    activeTab: 'tap', // 'history' | 'tap' | 'analytics'
    selectedCategoryId: null,
    keypadInput: '0',
    dateMode: 'today', // 'today' | 'yesterday' | 'custom'
    customDateStr: '',
    isCredit: false,
    selectedPendingLentId: null,

    // History filter ('today' | 'week' | 'month' | 'all')
    historyRange: 'today',

    // Spending period ('week' | 'month' | 'year')
    spendingPeriod: 'month',

    // Modals
    editingCategoryId: null,
    editingCatColor: '#E06C65',
    editingCatEmoji: '🍔',
    editingExpenseId: null,
    editingExpenseCatId: null,
    editingExpenseIsCredit: false,
    editingExpenseIsLentReturn: false,

    // Back-Tap 3-Step Shortcut Flow state
    backtapAmount: 0,
    backtapCategoryId: null,

    // Toast Undo
    lastUndoFn: null,
    toastTimer: null,
    audioCtx: null
  };

  // --- Formatting Helpers ---
  function hexToRgba(hex, alpha) {
    const clean = (hex || '#E06C65').replace('#', '');
    const num = parseInt(
      clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean,
      16
    );
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function formatCurrency(amount, decimals = 'auto') {
    const cur = storage.state.settings.currency || '₹';
    const val = Number(amount) || 0;
    const locale = storage.state.settings.currencyCode === 'INR' ? 'en-IN' : 'en-US';

    let minDec = 0;
    let maxDec = 2;
    if (decimals === 2) {
      minDec = 2;
      maxDec = 2;
    } else if (decimals === 0) {
      minDec = 0;
      maxDec = 0;
    } else {
      const isWhole = Math.abs(val - Math.round(val)) < 0.005;
      minDec = isWhole ? 0 : 2;
      maxDec = 2;
    }

    const str = val.toLocaleString(locale, {
      minimumFractionDigits: minDec,
      maximumFractionDigits: maxDec
    });
    return `${cur}${str}`;
  }

  function isSameDay(ts1, ts2) {
    const a = new Date(ts1);
    const b = new Date(ts2);
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  function formatDayGroupLabel(ts) {
    const now = new Date();
    const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (isSameDay(ts, now)) return 'TODAY';
    if (isSameDay(ts, yest)) return 'YESTERDAY';
    const d = new Date(ts);
    return d
      .toLocaleDateString('en-US', {
        weekday: 'short',
        day: 'numeric',
        month: 'short'
      })
      .toUpperCase();
  }

  function formatTime12h(ts) {
    return new Date(ts).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  }

  function toDatetimeLocal(ts) {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function getOrdinal(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function getCategoryById(id) {
    return (
      storage.state.categories.find((c) => c.id === id) ||
      storage.state.categories[0] || {
        id: 'cat_other',
        name: 'Other',
        emoji: '✨',
        color: '#8FA3BF'
      }
    );
  }

  // --- Subtle iOS Haptic & Tactile Click ---
  function triggerClick(type = 'tap') {
    if (!storage.state.settings.haptics) return;
    if (navigator.vibrate) {
      try {
        navigator.vibrate(type === 'save' ? [8, 24, 12] : 5);
      } catch (_) {}
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!ui.audioCtx) ui.audioCtx = new AC();
      if (ui.audioCtx.state === 'suspended') ui.audioCtx.resume();

      const now = ui.audioCtx.currentTime;
      const osc = ui.audioCtx.createOscillator();
      const gain = ui.audioCtx.createGain();
      osc.connect(gain);
      gain.connect(ui.audioCtx.destination);

      osc.type = 'sine';
      osc.frequency.setValueAtTime(type === 'save' ? 540 : 150, now);
      osc.frequency.exponentialRampToValueAtTime(type === 'save' ? 820 : 60, now + (type === 'save' ? 0.08 : 0.016));
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (type === 'save' ? 0.09 : 0.016));
      osc.start(now);
      osc.stop(now + (type === 'save' ? 0.095 : 0.02));
    } catch (_) {}
  }

  function showToast(message, undoCallback = null) {
    const toast = document.getElementById('tappy-toast');
    const textEl = document.getElementById('tappy-toast-text');
    const undoBtn = document.getElementById('tappy-toast-undo');

    textEl.textContent = message;
    ui.lastUndoFn = undoCallback;

    if (undoCallback) {
      undoBtn.classList.remove('hidden');
    } else {
      undoBtn.classList.add('hidden');
    }

    toast.classList.add('visible');
    if (ui.toastTimer) clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => {
      toast.classList.remove('visible');
      ui.lastUndoFn = null;
    }, undoCallback ? 4000 : 2200);
  }

  // --- Navigation (3 Bottom Tabs + Settings Overlay) ---
  function switchTab(tabName) {
    ui.activeTab = tabName;
    triggerClick('tap');

    document.querySelectorAll('.tab-view').forEach((v) => {
      v.classList.toggle('active', v.id === `view-${tabName}`);
    });

    document.querySelectorAll('.tappy-tab-bar .tappy-tab-item').forEach((btn) => {
      const active = btn.dataset.target === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    if (tabName === 'tap') renderTapView();
    if (tabName === 'history') renderHistoryView();
    if (tabName === 'analytics') renderSpendingView();
  }

  function openSettingsOverlay() {
    triggerClick('tap');
    renderSettingsView();
    document.getElementById('view-settings').classList.remove('hidden');
  }

  function closeSettingsOverlay() {
    triggerClick('tap');
    document.getElementById('view-settings').classList.add('hidden');
    renderTapView();
    renderHistoryView();
    renderSpendingView();
  }

  // ==========================================================================
  // SCREEN 1: "TAP" TAB (How much? + Categories + Date + Keypad + Save)
  // ==========================================================================
  function formatShortDate(ts) {
    const d = new Date(ts);
    const now = new Date();
    if (isSameDay(ts, now)) return 'Today';
    const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (isSameDay(ts, yest)) return 'Yesterday';
    return d.toLocaleDateString('en-US', {
      day: 'numeric',
      month: 'short',
      year: d.getFullYear() !== now.getFullYear() ? '2-digit' : undefined
    });
  }

  function renderTapPendingLentBar() {
    const barEl = document.getElementById('tap-pending-lent-bar');
    const labelEl = document.getElementById('tap-pending-lent-label');
    const stripEl = document.getElementById('tap-pending-lent-strip');
    if (!barEl || !labelEl || !stripEl) return;

    const isLentSelected = ui.selectedCategoryId === 'cat_lent';
    if (!isLentSelected) {
      ui.selectedPendingLentId = null;
      barEl.classList.add('hidden');
      return;
    }

    // Search ALL-TIME pending entries (including previous months / way back!)
    // - If Credit is ON (money coming IN): show pending "Owed to You" entries so you can settle who gave money back
    // - If Credit is OFF (money going OUT): show pending "You Owe" (borrowed) entries so you can settle who you paid back
    const targetDirection = ui.isCredit ? 'lent' : 'borrowed';
    const pendingList = storage.state.expenses.filter((e) => {
      if (!isLentEntry(e)) return false;
      if (getLentRemaining(e) <= 0.005) return false;
      const dir = e.lentDirection === 'borrowed' ? 'borrowed' : 'lent';
      return dir === targetDirection;
    });

    if (ui.selectedPendingLentId && !pendingList.some((e) => e.id === ui.selectedPendingLentId)) {
      ui.selectedPendingLentId = null;
    }

    if (pendingList.length === 0) {
      barEl.classList.add('hidden');
      return;
    }

    barEl.classList.remove('hidden');
    labelEl.textContent = ui.isCredit
      ? `PENDING TO RECEIVE BACK (${pendingList.length}) • TAP TO SETTLE`
      : `PENDING YOU OWE (${pendingList.length}) • TAP TO PAY BACK`;

    stripEl.innerHTML = '';
    pendingList.forEach((exp) => {
      const person = exp.lentPerson || exp.note || 'Someone';
      const remaining = getLentRemaining(exp);
      const isSelected = ui.selectedPendingLentId === exp.id;

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `pending-lent-chip${isSelected ? ' selected' : ''}${!ui.isCredit ? ' payback-mode' : ''}`;
      chip.innerHTML = `
        <span>${isSelected ? '✓ ' : ''}${person}</span>
        <span>${formatCurrency(remaining)}</span>
        <span class="chip-date">${formatShortDate(exp.timestamp)}</span>
      `;

      chip.addEventListener('click', () => {
        triggerClick('tap');
        if (ui.selectedPendingLentId === exp.id) {
          ui.selectedPendingLentId = null;
        } else {
          ui.selectedPendingLentId = exp.id;
          const noteInput = document.getElementById('tap-note-input');
          if (noteInput && !noteInput.value.trim()) {
            noteInput.value = person;
          }
          if ((parseFloat(ui.keypadInput) || 0) <= 0) {
            ui.keypadInput = String(remaining);
          }
        }
        renderTapAmount();
      });

      stripEl.appendChild(chip);
    });
  }

  function renderTapAmount() {
    const curEl = document.getElementById('tap-currency');
    const digitsEl = document.getElementById('tap-digits');
    const saveBtn = document.getElementById('tap-save-btn');
    const labelEl = document.getElementById('how-much-label');
    const rowEl = document.getElementById('tap-amount-row');
    const plusEl = document.getElementById('tap-credit-plus');
    const creditBtn = document.getElementById('tap-credit-btn');
    const noteInput = document.getElementById('tap-note-input');

    curEl.textContent = storage.state.settings.currency || '₹';

    const parts = ui.keypadInput.split('.');
    const intNum = parseInt(parts[0] || '0', 10);
    const locale = storage.state.settings.currencyCode === 'INR' ? 'en-IN' : 'en-US';
    const formattedInt = isNaN(intNum) ? '0' : intNum.toLocaleString(locale);
    const displayStr = parts.length > 1 ? `${formattedInt}.${parts[1]}` : formattedInt;

    digitsEl.textContent = displayStr;
    digitsEl.classList.toggle('long', displayStr.length > 8);

    const isLentSelected = ui.selectedCategoryId === 'cat_lent';
    renderTapPendingLentBar();

    const selectedPending = ui.selectedPendingLentId
      ? storage.state.expenses.find((e) => e.id === ui.selectedPendingLentId)
      : null;
    const isLentMode = isLentSelected && !ui.isCredit;

    // Update Credit / Lent visual theme on Tap Screen
    if (labelEl) {
      if (isLentSelected && selectedPending) {
        const pName = selectedPending.lentPerson || selectedPending.note || 'Someone';
        labelEl.textContent = ui.isCredit
          ? `Received back from ${pName}`
          : `Paying back ${pName}`;
      } else if (ui.isCredit) {
        labelEl.textContent = isLentSelected ? 'Taken / Returned? (Pick pending or add new)' : 'How much credited? (Added)';
      } else if (isLentMode) {
        labelEl.textContent = 'Lent to someone?';
      } else {
        labelEl.textContent = 'How much?';
      }
      labelEl.classList.toggle('credit-active', ui.isCredit);
      labelEl.classList.toggle('lent-active', isLentMode);
    }
    if (rowEl) {
      rowEl.classList.toggle('credit-active', ui.isCredit);
      rowEl.classList.toggle('lent-active', isLentMode);
    }
    if (plusEl) plusEl.classList.toggle('hidden', !ui.isCredit);
    if (creditBtn) {
      creditBtn.classList.toggle('active', ui.isCredit);
      creditBtn.textContent = ui.isCredit ? '+ Credit ✓' : 'Credit';
    }
    if (noteInput) {
      noteInput.placeholder = isLentSelected
        ? "Person's name (e.g. Monish)"
        : '+ add note';
    }

    const numVal = parseFloat(ui.keypadInput) || 0;
    saveBtn.classList.toggle('ready', numVal > 0);
    saveBtn.classList.toggle('credit-active', ui.isCredit);
    saveBtn.classList.toggle('lent-active', isLentMode);
    if (isLentSelected && selectedPending) {
      saveBtn.textContent = ui.isCredit ? 'Save Received Back ✓' : 'Save Paid Back ✓';
    } else if (ui.isCredit) {
      saveBtn.textContent = isLentSelected ? 'Save Borrowed (+)' : 'Save Credit (+)';
    } else if (isLentMode) {
      saveBtn.textContent = 'Save Lent 🤝';
    } else {
      saveBtn.textContent = 'Save';
    }
  }

  function renderTapCategories() {
    const strip = document.getElementById('tap-category-strip');
    const cats = storage.state.categories;
    if (!ui.selectedCategoryId || !cats.some((c) => c.id === ui.selectedCategoryId)) {
      ui.selectedCategoryId = cats[0] ? cats[0].id : null;
    }

    strip.innerHTML = '';
    cats.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = cat.id === ui.selectedCategoryId;
      btn.className = `tap-cat-pill${isSelected ? ' selected' : ''}`;
      btn.style.setProperty('--pill-color', cat.color);
      btn.style.setProperty('--pill-bg', hexToRgba(cat.color, 0.14));

      btn.innerHTML = `
        <span class="cat-emoji">${cat.emoji}</span>
        <span>${cat.name}</span>
      `;

      btn.addEventListener('click', () => {
        triggerClick('tap');
        ui.selectedCategoryId = cat.id;
        renderTapCategories();
        renderTapAmount();
      });

      strip.appendChild(btn);
    });
  }

  function renderTapDateRow() {
    const todayBtn = document.getElementById('date-btn-today');
    const yestBtn = document.getElementById('date-btn-yesterday');
    const pickBtn = document.getElementById('date-btn-pick');
    const pickLabel = document.getElementById('pick-date-label');

    todayBtn.classList.toggle('active', ui.dateMode === 'today');
    yestBtn.classList.toggle('active', ui.dateMode === 'yesterday');
    pickBtn.classList.toggle('active', ui.dateMode === 'custom');

    if (ui.dateMode === 'custom' && ui.customDateStr) {
      const [y, m, d] = ui.customDateStr.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      pickLabel.textContent = dt.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });
    } else {
      pickLabel.textContent = 'Pick date';
    }
  }

  function renderTapView() {
    renderTapAmount();
    renderTapCategories();
    renderTapDateRow();
    document.getElementById('tap-credit-btn').classList.toggle('active', ui.isCredit);
  }

  function handleKeypadInput(key) {
    triggerClick('tap');

    if (key === 'backspace') {
      if (ui.keypadInput.length > 1) {
        ui.keypadInput = ui.keypadInput.slice(0, -1);
      } else {
        ui.keypadInput = '0';
      }
      renderTapAmount();
      return;
    }

    if (key === '.') {
      if (!ui.keypadInput.includes('.')) {
        ui.keypadInput += '.';
      }
      renderTapAmount();
      return;
    }

    if (/^\d$/.test(key)) {
      if (ui.keypadInput.includes('.')) {
        const dec = ui.keypadInput.split('.')[1] || '';
        if (dec.length >= 2) return;
      }
      if (ui.keypadInput.replace('.', '').length >= 8) return;

      if (ui.keypadInput === '0') {
        ui.keypadInput = key;
      } else {
        ui.keypadInput += key;
      }
      renderTapAmount();
    }
  }

  async function saveTapExpense() {
    const amount = parseFloat(ui.keypadInput) || 0;
    const row = document.getElementById('tap-amount-row');

    if (amount <= 0) {
      row.classList.remove('shake');
      void row.offsetWidth;
      row.classList.add('shake');
      triggerClick('tap');
      return;
    }

    const now = new Date();
    let timestamp = now.getTime();

    if (ui.dateMode === 'yesterday') {
      const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, now.getHours(), now.getMinutes());
      timestamp = yest.getTime();
    } else if (ui.dateMode === 'custom' && ui.customDateStr) {
      const [y, m, d] = ui.customDateStr.split('-').map(Number);
      timestamp = new Date(y, m - 1, d, now.getHours(), now.getMinutes()).getTime();
    }

    const noteInput = document.getElementById('tap-note-input');
    const note = noteInput.value.trim();
    const cat = getCategoryById(ui.selectedCategoryId);

    // If settling a pending Lent / Borrowed entry selected on the Tap screen
    if (cat.id === 'cat_lent' && ui.selectedPendingLentId) {
      const targetId = ui.selectedPendingLentId;
      const res = await storage.recordLentRepayment(targetId, amount, note, timestamp);
      triggerClick('save');

      ui.keypadInput = '0';
      ui.dateMode = 'today';
      ui.customDateStr = '';
      ui.isCredit = false;
      ui.selectedPendingLentId = null;
      noteInput.value = '';
      renderTapView();
      renderHistoryView();
      renderSpendingView();

      if (res) {
        const pName = res.lentExp.lentPerson || 'Someone';
        const isBorrowed = res.lentExp.lentDirection === 'borrowed';
        showToast(
          isBorrowed
            ? `✓ Paid back ${formatCurrency(amount)} to ${pName}`
            : `💚 Received back ${formatCurrency(amount)} from ${pName}`
        );
      }
      return;
    }

    const saved = await storage.addExpense({
      amount,
      categoryId: cat.id,
      note,
      isCredit: ui.isCredit,
      timestamp
    });

    triggerClick('save');

    // Reset entry state
    ui.keypadInput = '0';
    ui.dateMode = 'today';
    ui.customDateStr = '';
    ui.isCredit = false;
    ui.selectedPendingLentId = null;
    noteInput.value = '';
    renderTapView();

    const toastMsg = saved.isLent
      ? (saved.lentDirection === 'borrowed'
        ? `🤝 Borrowed ${formatCurrency(saved.amount)} from ${saved.lentPerson || 'Someone'}`
        : `🤝 Lent ${formatCurrency(saved.amount)} to ${saved.lentPerson || 'Someone'}`)
      : saved.isCredit
      ? `💚 +${formatCurrency(saved.amount)} credited in ${cat.name}`
      : `${cat.emoji} ${formatCurrency(saved.amount)} saved in ${cat.name}`;

    showToast(toastMsg, async () => {
      await storage.deleteExpense(saved.id);
      renderHistoryView();
      renderSpendingView();
    });
  }

  // ==========================================================================
  // SCREEN 2: "HISTORY" -> "Expenses" Screen
  // ==========================================================================
  function getHistoryFilteredExpenses() {
    const now = new Date();
    const range = ui.historyRange;
    let startTs = 0;

    if (range === 'today') {
      startTs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0).getTime();
    } else if (range === 'week') {
      startTs = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0).getTime();
    } else if (range === 'month') {
      const startDay = Math.min(28, Math.max(1, Number(storage.state.settings.cycleStartDay) || 1));
      const d = now.getDate();
      startTs = d >= startDay
        ? new Date(now.getFullYear(), now.getMonth(), startDay, 0, 0, 0).getTime()
        : new Date(now.getFullYear(), now.getMonth() - 1, startDay, 0, 0, 0).getTime();
    }

    return storage.state.expenses.filter((e) => e.timestamp >= startTs);
  }

  let activeSwipeCloseFn = null;

  function attachSwipeActions(wrapEl, rowEl, leftActionsEl, rightActionsEl) {
    let startX = 0;
    let startY = 0;
    let baseOffset = 0;
    let currentX = 0;
    let dragging = false;
    let movedHorizontally = false;

    const ACTION_WIDTH = 88;

    const setOffset = (x, animate = true) => {
      currentX = x;
      rowEl.style.transition = animate ? 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)' : 'none';
      rowEl.style.transform = `translateX(${x}px)`;
      leftActionsEl.classList.toggle('visible', x > 4);
      rightActionsEl.classList.toggle('visible', x < -4);
    };

    const closeRow = () => {
      baseOffset = 0;
      setOffset(0, true);
      if (activeSwipeCloseFn === closeRow) {
        activeSwipeCloseFn = null;
      }
    };

    const onStart = (clientX, clientY) => {
      if (activeSwipeCloseFn && activeSwipeCloseFn !== closeRow) {
        activeSwipeCloseFn();
      }
      startX = clientX;
      startY = clientY;
      currentX = baseOffset;
      dragging = true;
      movedHorizontally = false;
      rowEl.style.transition = 'none';
    };

    const onMove = (clientX, clientY) => {
      if (!dragging) return;
      const dx = clientX - startX;
      const dy = clientY - startY;

      if (!movedHorizontally && Math.abs(dy) > Math.abs(dx) && Math.abs(dx) < 12) {
        dragging = false;
        setOffset(baseOffset, true);
        return;
      }

      if (Math.abs(dx) > 6) {
        movedHorizontally = true;
      }

      // Clamp between -104px (swipe left -> Delete button on right) and +104px (swipe right -> Edit button on left)
      const nextX = Math.max(-104, Math.min(104, baseOffset + dx));
      setOffset(nextX, false);
    };

    const onEnd = () => {
      if (!dragging) return;
      dragging = false;

      // Never auto-delete on swipe!
      // Swipe Left (<-) snaps open to -88px showing Delete button on the right
      // Swipe Right (->) snaps open to +88px showing Edit button on the left
      if (currentX <= -34) {
        baseOffset = -ACTION_WIDTH;
        setOffset(-ACTION_WIDTH, true);
        activeSwipeCloseFn = closeRow;
      } else if (currentX >= 34) {
        baseOffset = ACTION_WIDTH;
        setOffset(ACTION_WIDTH, true);
        activeSwipeCloseFn = closeRow;
      } else {
        closeRow();
      }
    };

    // Touch events (iPhone)
    rowEl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      onStart(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    rowEl.addEventListener('touchmove', (e) => {
      if (!dragging || e.touches.length !== 1) return;
      onMove(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });

    rowEl.addEventListener('touchend', onEnd);
    rowEl.addEventListener('touchcancel', onEnd);

    // Mouse drag support (for testing on PC/Mac)
    rowEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      onStart(e.clientX, e.clientY);
      const onMouseMove = (me) => onMove(me.clientX, me.clientY);
      const onMouseUp = () => {
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        onEnd();
      };
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    });

    return {
      closeRow,
      wasDragged: () => movedHorizontally,
      isOpen: () => baseOffset !== 0
    };
  }

  async function deleteExpenseWithUndo(expense) {
    const removed = await storage.deleteExpense(expense.id);
    if (!removed) return;
    triggerClick('tap');
    renderHistoryView();
    renderSpendingView();

    showToast(`Deleted ${formatCurrency(removed.amount)}`, async () => {
      await storage.restoreExpense(removed);
      renderHistoryView();
      renderSpendingView();
    });
  }

  function isLentEntry(exp) {
    return Boolean(exp && !exp.isLentReturn && (exp.isLent || exp.categoryId === 'cat_lent'));
  }

  function getLentRemaining(exp) {
    const returned = Number(exp.lentReturnedAmount) || 0;
    return Math.max(0, Math.round((exp.amount - returned) * 100) / 100);
  }

  function openLentRepaymentModal(lentExp) {
    const person = lentExp.lentPerson || lentExp.note || 'Someone';
    const remaining = getLentRemaining(lentExp);
    const isBorrowed = lentExp.lentDirection === 'borrowed';

    openGenericSheet({
      title: isBorrowed ? `Pay back ${person}` : `Received from ${person}`,
      bodyHTML: `
        <div class="sheet-field">
          <label class="sheet-label" for="lent-return-amount">${isBorrowed ? 'AMOUNT PAID BACK' : 'AMOUNT RETURNED'} (REMAINING: ${formatCurrency(remaining)})</label>
          <input type="number" id="lent-return-amount" class="sheet-text-input large-num" value="${remaining}" min="0.01" step="0.01" />
        </div>
        <div class="sheet-field">
          <label class="sheet-label" for="lent-return-note">NOTE (OPTIONAL)</label>
          <input type="text" id="lent-return-note" class="sheet-text-input" placeholder="e.g. UPI / Cash" maxlength="60" />
        </div>
      `,
      actionText: 'Confirm ✓',
      onAction: async () => {
        const amt = parseFloat(document.getElementById('lent-return-amount').value);
        const note = document.getElementById('lent-return-note').value.trim();
        if (!amt || amt <= 0) return;

        const res = await storage.recordLentRepayment(lentExp.id, amt, note);
        if (!res) return;
        triggerClick('save');
        closeGenericSheet();
        renderHistoryView();
        renderSpendingView();
        showToast(
          isBorrowed
            ? `✓ Paid back ${formatCurrency(amt)} to ${person}`
            : `💚 ${formatCurrency(amt)} received back from ${person}`
        );
      }
    });
  }

  async function switchLentDirection(expenseId) {
    const exp = storage.state.expenses.find((e) => e.id === expenseId);
    if (!exp || !isLentEntry(exp)) return;

    const nextDirection = exp.lentDirection === 'borrowed' ? 'lent' : 'borrowed';
    const nextIsCredit = nextDirection === 'borrowed';

    await storage.updateExpense(exp.id, {
      isLent: true,
      lentDirection: nextDirection,
      isCredit: nextIsCredit
    });
    triggerClick('tap');
    renderHistoryView();
    renderSpendingView();
    renderTapPendingLentBar();
    showToast(
      nextDirection === 'borrowed'
        ? '⇄ Switched to You Owe'
        : '⇄ Switched to Owed to You'
    );
  }

  function renderLentManagerView() {
    const container = document.getElementById('history-groups-container');
    const totalEl = document.getElementById('history-total-amount');
    const totalLabelEl = document.querySelector('.total-bar-label');
    const creditSubEl = document.getElementById('history-credit-sub');

    // Always show ALL-TIME lent & borrowed records (including previous months & way back)
    const allLentItems = storage.state.expenses.filter((e) => isLentEntry(e));
    const pendingOwedToYou = allLentItems.filter((e) => e.lentDirection !== 'borrowed' && getLentRemaining(e) > 0.005);
    const pendingYouOwe = allLentItems.filter((e) => e.lentDirection === 'borrowed' && getLentRemaining(e) > 0.005);
    const settled = allLentItems.filter((e) => getLentRemaining(e) <= 0.005);

    const totalOwedToYou = pendingOwedToYou.reduce((sum, e) => sum + getLentRemaining(e), 0);
    const totalYouOwe = pendingYouOwe.reduce((sum, e) => sum + getLentRemaining(e), 0);

    if (totalLabelEl) totalLabelEl.textContent = 'Owed to you';
    totalEl.textContent = formatCurrency(totalOwedToYou);
    totalEl.classList.remove('credit-positive');
    totalEl.classList.toggle('lent-amber', totalOwedToYou > 0);
    if (creditSubEl) {
      if (totalYouOwe > 0) {
        creditSubEl.textContent = `You owe: ${formatCurrency(totalYouOwe)}`;
        creditSubEl.classList.remove('hidden');
      } else {
        creditSubEl.classList.add('hidden');
      }
    }

    container.innerHTML = '';

    // Summary KPIs
    const summaryEl = document.createElement('div');
    summaryEl.className = 'lent-summary-row';
    summaryEl.innerHTML = `
      <div class="lent-summary-card">
        <span class="lent-summary-label">Owed to You</span>
        <span class="lent-summary-val owed">${formatCurrency(totalOwedToYou)}</span>
      </div>
      <div class="lent-summary-card">
        <span class="lent-summary-label">You Owe</span>
        <span class="lent-summary-val borrowed">${formatCurrency(totalYouOwe)}</span>
      </div>
    `;
    container.appendChild(summaryEl);

    if (allLentItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-placeholder';
      empty.innerHTML = 'No lent or borrowed entries yet.<br/><span style="font-size:12.5px; color:#55555B;">Select 🤝 Lent on Tap to lend money, or 🤝 Lent + Credit when someone gives you money.</span>';
      container.appendChild(empty);
      return;
    }

    const renderCards = (list, heading, mode) => {
      if (list.length === 0) return;
      const lbl = document.createElement('div');
      lbl.className = 'lent-section-label';
      lbl.textContent = heading;
      container.appendChild(lbl);

      list.forEach((exp) => {
        const person = exp.lentPerson || exp.note || 'Someone';
        const remaining = getLentRemaining(exp);
        const returnedAmt = Number(exp.lentReturnedAmount) || 0;
        const isBorrowed = exp.lentDirection === 'borrowed';
        const isPending = mode !== 'settled';
        const card = document.createElement('div');
        card.className = 'lent-card';

        const avatarBg = !isPending
          ? 'rgba(72, 199, 116, 0.16)'
          : isBorrowed
          ? 'rgba(90, 158, 232, 0.18)'
          : 'rgba(255, 159, 10, 0.16)';

        const badgeHtml = !isPending
          ? '<span class="lent-badge-settled">SETTLED ✓</span>'
          : isBorrowed
          ? '<span class="lent-badge-borrowed">YOU OWE</span>'
          : '<span class="lent-badge-owed">OWED TO YOU</span>';

        const amtClass = !isPending ? ' settled' : (isBorrowed ? ' borrowed' : '');
        const actionWord = isBorrowed ? 'Borrowed' : 'Lent';
        const settledWord = isBorrowed ? 'Paid back' : 'Returned';

        card.innerHTML = `
          <div class="lent-card-top">
            <div class="lent-card-left">
              <div class="expense-avatar-circle" style="background: ${avatarBg}">
                🤝
              </div>
              <div style="min-width:0;">
                <div class="lent-card-person">
                  <span>${person}</span>
                  ${badgeHtml}
                </div>
                <div class="lent-card-meta">
                  ${actionWord} ${formatShortDate(exp.timestamp)} • ${formatTime12h(exp.timestamp)}
                  ${exp.lentReturnedAt ? `<br/>${settledWord} ${formatShortDate(exp.lentReturnedAt)} • ${formatTime12h(exp.lentReturnedAt)}` : ''}
                </div>
              </div>
            </div>
            <div class="lent-card-right">
              <div class="lent-card-owed-amt${amtClass}">${formatCurrency(isPending ? remaining : exp.amount)}</div>
              ${returnedAmt > 0 && isPending ? `<div class="lent-card-total-sub">of ${formatCurrency(exp.amount)}</div>` : ''}
            </div>
          </div>
          <div class="lent-card-actions">
            ${isPending ? `<button type="button" class="lent-return-btn${isBorrowed ? ' pay-back-btn' : ''}">${isBorrowed ? '✓ Paid Back' : '✓ Received Back'}</button>` : ''}
            ${isPending ? `<button type="button" class="lent-switch-btn" title="Switch between Owed to You and You Owe">⇄ ${isBorrowed ? 'Owed to You' : 'You Owe'}</button>` : ''}
            <button type="button" class="lent-edit-btn">Edit</button>
          </div>
        `;

        if (isPending) {
          card.querySelector('.lent-return-btn').addEventListener('click', () => {
            openLentRepaymentModal(exp);
          });
          card.querySelector('.lent-switch-btn').addEventListener('click', () => {
            switchLentDirection(exp.id);
          });
        }
        card.querySelector('.lent-edit-btn').addEventListener('click', () => {
          openEditExpenseModal(exp.id);
        });

        container.appendChild(card);
      });
    };

    renderCards(pendingOwedToYou, `Pending — Owed to You (${pendingOwedToYou.length})`, 'owed');
    renderCards(pendingYouOwe, `Pending — You Owe (${pendingYouOwe.length})`, 'borrowed');
    renderCards(settled, `Settled (${settled.length})`, 'settled');
  }

  function renderHistoryView() {
    document.querySelectorAll('#history-filter-pills .tappy-filter-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.range === ui.historyRange);
    });

    if (ui.historyRange === 'lent') {
      renderLentManagerView();
      return;
    }

    const totalLabelEl = document.querySelector('.total-bar-label');
    if (totalLabelEl) totalLabelEl.textContent = 'Total';
    const totalEl = document.getElementById('history-total-amount');
    totalEl.classList.remove('lent-amber');

    const filtered = getHistoryFilteredExpenses();

    // Calculate Gross Expenses, Credits Added, and Net Expense (Spent minus Credited)
    let grossExpenses = 0;
    let totalCredits = 0;
    filtered.forEach((e) => {
      if (e.isCredit) {
        totalCredits += e.amount;
      } else {
        grossExpenses += e.amount;
      }
    });
    const netTotal = grossExpenses - totalCredits;

    const creditSubEl = document.getElementById('history-credit-sub');

    if (netTotal < 0) {
      totalEl.textContent = `+${formatCurrency(Math.abs(netTotal))}`;
      totalEl.classList.add('credit-positive');
    } else {
      totalEl.textContent = formatCurrency(netTotal);
      totalEl.classList.remove('credit-positive');
    }

    if (creditSubEl) {
      if (totalCredits > 0) {
        creditSubEl.textContent = `Spent ${formatCurrency(grossExpenses)} • Credited +${formatCurrency(totalCredits)}`;
        creditSubEl.classList.remove('hidden');
      } else {
        creditSubEl.textContent = '';
        creditSubEl.classList.add('hidden');
      }
    }

    const container = document.getElementById('history-groups-container');
    container.innerHTML = '';

    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-placeholder">No expenses logged for this period.</div>`;
      return;
    }

    // Group by calendar day
    const groups = [];
    const map = new Map();

    filtered.forEach((exp) => {
      const d = new Date(exp.timestamp);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      if (!map.has(key)) {
        const g = {
          key,
          label: formatDayGroupLabel(exp.timestamp),
          subtotal: 0,
          items: []
        };
        map.set(key, g);
        groups.push(g);
      }
      const g = map.get(key);
      g.items.push(exp);
      // Credit deducts from the day's expense subtotal
      g.subtotal += exp.isCredit ? -exp.amount : exp.amount;
    });

    groups.forEach((g) => {
      const groupEl = document.createElement('div');
      groupEl.className = 'expense-day-group';

      const headerEl = document.createElement('div');
      headerEl.className = 'expense-day-header';
      const isDayCreditNet = g.subtotal < 0;
      const daySubtotalStr = isDayCreditNet
        ? `+${formatCurrency(Math.abs(g.subtotal))}`
        : formatCurrency(g.subtotal);

      headerEl.innerHTML = `
        <span class="day-header-title">${g.label}</span>
        <span class="day-header-total${isDayCreditNet ? ' credit-positive' : ''}">${daySubtotalStr}</span>
      `;
      groupEl.appendChild(headerEl);

      g.items.forEach((exp) => {
        const cat = getCategoryById(exp.categoryId);
        const wrap = document.createElement('div');
        wrap.className = 'expense-swipe-wrap';

        // Left action drawer (revealed when swiping RIGHT -> shows Edit button)
        const leftActions = document.createElement('div');
        leftActions.className = 'swipe-actions-left';
        leftActions.innerHTML = `
          <button type="button" class="swipe-action-btn swipe-btn-edit">Edit</button>
        `;

        // Right action drawer (revealed when swiping LEFT <- shows Delete button)
        const rightActions = document.createElement('div');
        rightActions.className = 'swipe-actions-right';
        rightActions.innerHTML = `
          <button type="button" class="swipe-action-btn swipe-btn-delete">Delete</button>
        `;

        const row = document.createElement('div');
        row.className = 'expense-item-row';
        const noteDisplay = exp.note || '';
        const isLentRow = isLentEntry(exp);
        const lentRemaining = isLentRow ? getLentRemaining(exp) : 0;
        const amountStr = exp.isCredit
          ? `+${formatCurrency(exp.amount)}`
          : `-${formatCurrency(exp.amount)}`;

        let badgeHtml = '';
        if (exp.isLentReturn) {
          badgeHtml = exp.lentDirection === 'paid_back'
            ? '<span class="lent-badge-settled">PAID BACK</span>'
            : '<span class="lent-badge-settled">RETURNED</span>';
        } else if (isLentRow) {
          if (lentRemaining <= 0.005) {
            badgeHtml = '<span class="lent-badge-settled">SETTLED ✓</span>';
          } else if (exp.lentDirection === 'borrowed') {
            badgeHtml = '<span class="lent-badge-borrowed">YOU OWE</span>';
          } else {
            badgeHtml = '<span class="lent-badge-owed">OWED</span>';
          }
        } else if (exp.isCredit) {
          badgeHtml = '<span class="credit-badge-pill">+ CREDIT</span>';
        }

        const amountColorClass = exp.isCredit
          ? ' credit-amount'
          : (isLentRow && lentRemaining > 0.005 ? ' lent-amount' : ' expense-debit');

        row.innerHTML = `
          <div class="expense-item-left">
            <div class="expense-avatar-circle" style="background: ${exp.isCredit ? 'rgba(72, 199, 116, 0.16)' : hexToRgba(cat.color, 0.16)}">
              ${cat.emoji}
            </div>
            <div class="expense-text-col">
              <div class="expense-cat-title">
                <span>${cat.name}</span>
                ${badgeHtml}
              </div>
              ${noteDisplay ? `<div class="expense-note-sub">${noteDisplay}</div>` : ''}
            </div>
          </div>
          <div class="expense-item-right">
            <div class="expense-amount-val${amountColorClass}">${amountStr}</div>
            <div class="expense-time-sub">${formatTime12h(exp.timestamp)}</div>
          </div>
        `;

        const swipeCtrl = attachSwipeActions(wrap, row, leftActions, rightActions);

        // Swipe Right -> Tap Edit button
        leftActions.querySelector('.swipe-btn-edit').addEventListener('click', (e) => {
          e.stopPropagation();
          swipeCtrl.closeRow();
          openEditExpenseModal(exp.id);
        });

        // Swipe Left -> Tap Delete button
        rightActions.querySelector('.swipe-btn-delete').addEventListener('click', (e) => {
          e.stopPropagation();
          swipeCtrl.closeRow();
          deleteExpenseWithUndo(exp);
        });

        row.addEventListener('click', () => {
          if (swipeCtrl.wasDragged() || swipeCtrl.isOpen()) {
            swipeCtrl.closeRow();
            return;
          }
          openEditExpenseModal(exp.id);
        });

        wrap.appendChild(leftActions);
        wrap.appendChild(rightActions);
        wrap.appendChild(row);
        groupEl.appendChild(wrap);
      });

      container.appendChild(groupEl);
    });
  }

  // ==========================================================================
  // SCREEN 3: "ANALYTICS" -> "Spending" Screen + Interactive Charts
  // ==========================================================================
  function renderSpendingChart(period, periodExpenses, totalSpent, dailyAvg, now) {
    const titleEl = document.getElementById('spending-chart-title');
    const subEl = document.getElementById('spending-chart-sub');
    const calloutEl = document.getElementById('spending-chart-callout');
    const stageEl = document.getElementById('spending-bars-stage');
    const avgLineEl = document.getElementById('spending-avg-line');
    const avgTagEl = document.getElementById('spending-avg-tag');
    if (!stageEl) return;

    stageEl.innerHTML = '';
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();

    const buckets = [];

    if (period === 'week') {
      titleEl.textContent = '7-Day Spending Trend';
      const startDt = new Date(y, m, d - 6);
      subEl.textContent = `${startDt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;

      for (let i = 6; i >= 0; i--) {
        const dt = new Date(y, m, d - i);
        const s = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), 0, 0, 0).getTime();
        const e = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + 1, 0, 0, 0).getTime();
        const bucketItems = periodExpenses.filter((exp) => exp.timestamp >= s && exp.timestamp < e);
        const val = Math.max(
          0,
          bucketItems.reduce((sum, exp) => sum + (exp.isCredit ? -exp.amount : exp.amount), 0)
        );

        buckets.push({
          label: dt.toLocaleDateString('en-US', { weekday: 'short' }),
          fullLabel: dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
          value: val,
          count: bucketItems.length,
          active: i === 0
        });
      }
    } else if (period === 'month') {
      const monthName = now.toLocaleDateString('en-US', { month: 'short' });
      const daysInMonth = new Date(y, m + 1, 0).getDate();
      titleEl.textContent = 'Daily Spending Trend';
      subEl.textContent = `${monthName} 1 – ${monthName} ${daysInMonth} • Tap any bar`;

      for (let day = 1; day <= daysInMonth; day++) {
        const s = new Date(y, m, day, 0, 0, 0).getTime();
        const e = new Date(y, m, day + 1, 0, 0, 0).getTime();
        const bucketItems = periodExpenses.filter((exp) => exp.timestamp >= s && exp.timestamp < e);
        const val = Math.max(
          0,
          bucketItems.reduce((sum, exp) => sum + (exp.isCredit ? -exp.amount : exp.amount), 0)
        );

        const showTick = day === 1 || day % 5 === 0 || day === daysInMonth;
        buckets.push({
          label: showTick ? String(day) : '',
          fullLabel: `${monthName} ${day}`,
          value: val,
          count: bucketItems.length,
          active: day === d
        });
      }
    } else {
      // Year mode: 12 months
      titleEl.textContent = 'Monthly Spending Trend';
      subEl.textContent = `Jan ${y} – Dec ${y} • Tap any bar`;
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

      monthNames.forEach((mName, mIdx) => {
        const s = new Date(y, mIdx, 1, 0, 0, 0).getTime();
        const e = new Date(y, mIdx + 1, 1, 0, 0, 0).getTime();
        const bucketItems = periodExpenses.filter((exp) => exp.timestamp >= s && exp.timestamp < e);
        const val = Math.max(
          0,
          bucketItems.reduce((sum, exp) => sum + (exp.isCredit ? -exp.amount : exp.amount), 0)
        );

        buckets.push({
          label: mName.slice(0, 1),
          fullLabel: `${mName} ${y}`,
          value: val,
          count: bucketItems.length,
          active: mIdx === m
        });
      });
    }

    const maxVal = Math.max(...buckets.map((b) => b.value), 1);
    const activeBucket = buckets.find((b) => b.active) || buckets[buckets.length - 1];
    const formatCallout = (b) => b.count > 0
      ? `${b.fullLabel}: ${formatCurrency(b.value)} (${b.count})`
      : `${b.fullLabel}: ${formatCurrency(b.value)}`;
    calloutEl.textContent = activeBucket ? formatCallout(activeBucket) : formatCurrency(totalSpent);

    // Position Horizontal Dashed Average Guide Line
    const avgMetric = period === 'year' ? Math.round(totalSpent / 12) : dailyAvg;
    if (totalSpent > 0 && avgMetric > 0) {
      const pctFromBottom = Math.min(92, Math.max(12, Math.round((avgMetric / maxVal) * 82) + 14));
      avgLineEl.style.bottom = `${pctFromBottom}%`;
      avgLineEl.classList.remove('hidden');
      avgTagEl.textContent = `avg ${formatCurrency(avgMetric)}`;
    } else {
      avgLineEl.classList.add('hidden');
    }

    buckets.forEach((b) => {
      const col = document.createElement('div');
      const isAboveAvg = avgMetric > 0 && b.value > avgMetric;
      col.className = `spending-bar-col${b.value > 0 ? ' has-spend' : ''}${isAboveAvg ? ' above-avg' : ''}${b.active ? ' active' : ''}`;
      const heightPct = b.value > 0 ? Math.max(8, Math.round((b.value / maxVal) * 100)) : 4;

      col.innerHTML = `
        <div class="spending-bar-track">
          <div class="spending-bar-fill" style="height: ${heightPct}%"></div>
        </div>
        <span class="spending-bar-label">${b.label}</span>
      `;

      col.addEventListener('click', () => {
        triggerClick('tap');
        stageEl.querySelectorAll('.spending-bar-col').forEach((el) => el.classList.remove('active'));
        col.classList.add('active');
        calloutEl.textContent = formatCallout(b);
      });

      stageEl.appendChild(col);
    });

    return buckets;
  }

  function renderSpendingView() {
    const period = ui.spendingPeriod;
    document.querySelectorAll('#spending-period-pills .spending-period-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.period === period);
    });

    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const d = now.getDate();

    let startTs = 0;
    let totalDaysInPeriod = 30;
    let elapsedDays = 1;
    let labelText = 'Spent this month';

    if (period === 'week') {
      labelText = 'Spent this week';
      startTs = new Date(y, m, d - 6, 0, 0, 0).getTime();
      totalDaysInPeriod = 7;
      elapsedDays = 7;
    } else if (period === 'month') {
      labelText = 'Spent this month';
      const startDay = Math.min(28, Math.max(1, Number(storage.state.settings.cycleStartDay) || 1));
      const cycleStart = d >= startDay
        ? new Date(y, m, startDay, 0, 0, 0)
        : new Date(y, m - 1, startDay, 0, 0, 0);
      const cycleEnd = d >= startDay
        ? new Date(y, m + 1, startDay, 0, 0, 0)
        : new Date(y, m, startDay, 0, 0, 0);

      startTs = cycleStart.getTime();
      totalDaysInPeriod = Math.max(1, Math.round((cycleEnd.getTime() - cycleStart.getTime()) / 86400000));
      elapsedDays = Math.max(1, Math.ceil((now.getTime() - cycleStart.getTime()) / 86400000));
    } else {
      labelText = 'Spent this year';
      const yearStart = new Date(y, 0, 1, 0, 0, 0);
      startTs = yearStart.getTime();
      totalDaysInPeriod = 365;
      elapsedDays = Math.max(1, Math.ceil((now.getTime() - yearStart.getTime()) / 86400000));
    }

    const periodExpenses = storage.state.expenses.filter((e) => e.timestamp >= startTs);

    // Exclude Lent transactions from actual Spending analytics (Lent is tracked separately in the Money Lent banner)
    const spendingEntries = periodExpenses.filter((e) => e.categoryId !== 'cat_lent' && !e.isLent && !e.isLentReturn);

    let grossSpent = 0;
    let totalCredited = 0;
    spendingEntries.forEach((e) => {
      if (e.isCredit) {
        totalCredited += e.amount;
      } else {
        grossSpent += e.amount;
      }
    });
    const netSpent = grossSpent - totalCredited;
    const totalSpent = Math.max(0, netSpent);

    // On the Spending main dashboard, do NOT show credit text/badges — only the money color changes to green if net is positive
    document.getElementById('spending-kpi-label').textContent = labelText;
    const kpiTotalEl = document.getElementById('spending-kpi-total');
    if (netSpent < 0) {
      kpiTotalEl.textContent = formatCurrency(Math.abs(netSpent));
      kpiTotalEl.style.color = 'var(--tappy-green)';
    } else {
      kpiTotalEl.textContent = formatCurrency(totalSpent);
      kpiTotalEl.style.color = '';
    }

    // Budget left KPI Card + visual progress bar
    const budgetLimit = Number(storage.state.settings.monthlyBudget) || 0;
    const budgetLeftEl = document.getElementById('spending-budget-left');
    const budgetBarEl = document.getElementById('spending-budget-bar');
    const budgetFillEl = document.getElementById('spending-budget-fill');
    if (budgetLimit <= 0) {
      budgetLeftEl.textContent = '—';
      budgetLeftEl.style.color = '';
      if (budgetBarEl) budgetBarEl.classList.add('hidden');
    } else {
      const scaledLimit = period === 'week'
        ? Math.round(budgetLimit / 4.3)
        : period === 'year'
        ? budgetLimit * 12
        : budgetLimit;
      const left = scaledLimit - netSpent;
      budgetLeftEl.textContent = left >= 0 ? formatCurrency(left) : `-${formatCurrency(Math.abs(left))}`;
      const usedPct = scaledLimit > 0 ? Math.max(0, Math.round((netSpent / scaledLimit) * 100)) : 0;
      const barColor = usedPct >= 95 ? '#FF453A' : usedPct >= 75 ? '#FF9F0A' : 'var(--tappy-green)';
      budgetLeftEl.style.color = left < 0 ? '#FF453A' : '';
      if (budgetBarEl && budgetFillEl) {
        budgetBarEl.classList.remove('hidden');
        budgetFillEl.style.width = `${Math.min(100, usedPct)}%`;
        budgetFillEl.style.background = barColor;
      }
    }

    // Cashflow Summary Strip (Spent Out vs Credited In vs Txns)
    const grossEl = document.getElementById('spending-gross-spent');
    const creditedEl = document.getElementById('spending-total-credited');
    const txnCountEl = document.getElementById('spending-txn-count');
    if (grossEl) grossEl.textContent = grossSpent > 0 ? `-${formatCurrency(grossSpent)}` : formatCurrency(0);
    if (creditedEl) creditedEl.textContent = totalCredited > 0 ? `+${formatCurrency(totalCredited)}` : formatCurrency(0);
    if (txnCountEl) txnCountEl.textContent = String(spendingEntries.length);

    // Pace & Daily Average Calculation
    const dailyAvg = Math.round(totalSpent / elapsedDays);
    const onPaceFor = Math.round((totalSpent / elapsedDays) * totalDaysInPeriod);

    document.getElementById('spending-pace-amount').textContent = formatCurrency(onPaceFor);
    document.getElementById('spending-daily-avg').textContent = `${formatCurrency(dailyAvg)}/day average`;

    // Interactive Spending Trend Bar Chart (Week / Month / Year)
    const chartBuckets = renderSpendingChart(period, spendingEntries, totalSpent, dailyAvg, now) || [];

    // Update Compact Money Lent Banner on Spending Screen (All-Time Pending)
    const lentBanner = document.getElementById('spending-lent-banner');
    if (lentBanner) {
      const allLent = storage.state.expenses.filter((e) => isLentEntry(e));
      const pendingOwed = allLent.filter((e) => e.lentDirection !== 'borrowed' && getLentRemaining(e) > 0.005);
      const pendingYouOwe = allLent.filter((e) => e.lentDirection === 'borrowed' && getLentRemaining(e) > 0.005);
      const totalOwed = pendingOwed.reduce((s, e) => s + getLentRemaining(e), 0);
      const totalYouOwe = pendingYouOwe.reduce((s, e) => s + getLentRemaining(e), 0);
      const pendingCount = pendingOwed.length + pendingYouOwe.length;

      if (allLent.length > 0) {
        lentBanner.classList.remove('hidden');
        document.getElementById('spending-lent-amount').textContent = totalOwed > 0
          ? formatCurrency(totalOwed)
          : formatCurrency(totalYouOwe);
        document.getElementById('spending-lent-sub').textContent = pendingCount > 0
          ? `${pendingOwed.length > 0 ? `${pendingOwed.length} owed to you` : ''}${pendingOwed.length > 0 && pendingYouOwe.length > 0 ? ' • ' : ''}${pendingYouOwe.length > 0 ? `${pendingYouOwe.length} you owe` : ''}`
          : 'All lent & borrowed settled ✓';
      } else {
        lentBanner.classList.add('hidden');
      }
    }

    // By Category Breakdown Card (Do not show credit-only items or credit badges on Spending main dashboard)
    const catListEl = document.getElementById('spending-category-list');
    catListEl.innerHTML = '';
    const stackedBarEl = document.getElementById('spending-stacked-bar');
    if (stackedBarEl) stackedBarEl.innerHTML = '';

    const expenseOnlyEntries = spendingEntries.filter((e) => !e.isCredit);
    const insightsRowEl = document.getElementById('spending-insights-row');

    if (expenseOnlyEntries.length === 0) {
      if (insightsRowEl) insightsRowEl.classList.add('hidden');
      catListEl.innerHTML = `<div class="empty-placeholder" style="padding: 24px 0;">No expenses in this period yet.</div>`;
      return;
    }

    const catMap = new Map();
    spendingEntries.forEach((e) => {
      const prev = catMap.get(e.categoryId) || { amount: 0, expenseCount: 0, items: [] };
      if (e.isCredit) {
        prev.amount -= e.amount;
      } else {
        prev.amount += e.amount;
        prev.expenseCount += 1;
      }
      prev.items.push(e);
      catMap.set(e.categoryId, prev);
    });

    // Only display categories that actually have spending (don't show pure credit entries on Spending dashboard)
    const visibleEntries = Array.from(catMap.entries()).filter(([, data]) => data.expenseCount > 0);
    const positiveSum = visibleEntries.reduce((s, [, d]) => s + Math.max(0, d.amount), 0) || 1;

    const ranked = visibleEntries
      .map(([catId, data]) => ({
        category: getCategoryById(catId),
        amount: data.amount,
        expenseCount: data.expenseCount,
        items: data.items,
        pct: data.amount > 0 ? Math.round((data.amount / positiveSum) * 100) : 0,
        exactPct: data.amount > 0 ? (data.amount / positiveSum) * 100 : 0
      }))
      .sort((a, b) => b.amount - a.amount);

    // Populate Quick Insights Strip
    if (insightsRowEl) {
      insightsRowEl.classList.remove('hidden');
      const topCatEl = document.getElementById('insight-top-cat');
      const peakLblEl = document.getElementById('insight-peak-label');
      const peakValEl = document.getElementById('insight-peak-val');
      const avgTxnEl = document.getElementById('insight-avg-txn');

      if (topCatEl && ranked.length > 0) {
        topCatEl.textContent = `${ranked[0].category.emoji} ${ranked[0].category.name} (${ranked[0].pct}%)`;
      }
      if (peakLblEl) {
        peakLblEl.textContent = period === 'year' ? 'Peak Month' : 'Peak Day';
      }
      const peakBucket = chartBuckets.reduce((best, b) => (b.value > (best ? best.value : 0) ? b : best), null);
      if (peakValEl) {
        peakValEl.textContent = peakBucket && peakBucket.value > 0
          ? `${peakBucket.fullLabel} • ${formatCurrency(peakBucket.value)}`
          : '—';
      }
      if (avgTxnEl) {
        avgTxnEl.textContent = formatCurrency(Math.round(grossSpent / expenseOnlyEntries.length));
      }
    }

    // Render Stacked Multi-Category Bar inside Chart Card
    if (stackedBarEl) {
      ranked.forEach((row) => {
        if (row.exactPct <= 0) return;
        const seg = document.createElement('div');
        seg.className = 'stacked-bar-seg';
        seg.style.width = `${Math.max(3, row.exactPct)}%`;
        seg.style.background = row.category.color;
        seg.title = `${row.category.name}: ${row.pct}%`;
        stackedBarEl.appendChild(seg);
      });
    }

    ranked.forEach((row) => {
      const itemEl = document.createElement('div');
      itemEl.className = 'by-cat-item';
      const isCreditNet = row.amount < 0;
      const amtStr = formatCurrency(Math.abs(row.amount), 2);

      itemEl.innerHTML = `
        <div class="by-cat-accent-bar" style="background: ${row.category.color}"></div>
        <div class="by-cat-main">
          <div class="by-cat-top-line">
            <div class="by-cat-name-wrap">
              <span>${row.category.emoji}</span>
              <span>${row.category.name}</span>
              <span class="by-cat-count">(${row.expenseCount})</span>
            </div>
            <div class="by-cat-amount-wrap">
              <span style="${isCreditNet ? 'color: var(--tappy-green);' : ''}">${amtStr}</span>
              <span class="by-cat-chevron">›</span>
            </div>
          </div>
          <div class="by-cat-bottom-line">
            <div class="by-cat-progress-track">
              <div class="by-cat-progress-fill" style="width: ${Math.max(4, row.pct)}%; background: ${row.category.color}"></div>
            </div>
            <span class="by-cat-pct">${row.pct}%</span>
          </div>
        </div>
      `;

      itemEl.addEventListener('click', () => {
        openCategoryDrilldownModal(row.category, row.items, row.amount);
      });

      catListEl.appendChild(itemEl);
    });
  }

  // ==========================================================================
  // SCREEN 4: FULL-SCREEN SETTINGS & DRAG-TO-REORDER CATEGORIES
  // ==========================================================================
  function renderSettingsCategories() {
    const container = document.getElementById('settings-categories-list');
    container.innerHTML = '';
    const cats = storage.state.categories;

    cats.forEach((cat) => {
      const row = document.createElement('div');
      row.className = 'settings-cat-item';
      row.dataset.id = cat.id;

      row.innerHTML = `
        <div class="settings-cat-left">
          <span class="settings-cat-emoji">${cat.emoji}</span>
          <span class="settings-cat-name">${cat.name}</span>
        </div>
        <div class="settings-cat-right">
          <button type="button" class="settings-cat-delete" aria-label="Delete ${cat.name}">✕</button>
          <span class="settings-cat-drag" title="Drag to reorder">≡</span>
        </div>
      `;

      // Tap category name/emoji to edit
      row.querySelector('.settings-cat-left').addEventListener('click', () => {
        openCategoryModal(cat);
      });

      // Tap red '✕' to delete category
      row.querySelector('.settings-cat-delete').addEventListener('click', async (e) => {
        e.stopPropagation();
        if (storage.state.categories.length <= 1) {
          showToast('At least 1 category is required');
          return;
        }
        await storage.deleteCategory(cat.id);
        triggerClick('tap');
        renderSettingsCategories();
        renderTapCategories();
        showToast(`Removed ${cat.emoji} ${cat.name}`);
      });

      // Drag handle '≡' pointer drag-and-drop
      const dragHandle = row.querySelector('.settings-cat-drag');
      dragHandle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        row.classList.add('dragging');
        dragHandle.setPointerCapture(e.pointerId);

        const onPointerMove = (moveEv) => {
          const y = moveEv.clientY;
          const siblings = [...container.querySelectorAll('.settings-cat-item:not(.dragging)')];
          const nextSibling = siblings.find((sib) => {
            const rect = sib.getBoundingClientRect();
            return y < rect.top + rect.height / 2;
          });
          if (nextSibling) {
            container.insertBefore(row, nextSibling);
          } else {
            container.appendChild(row);
          }
        };

        const onPointerUp = async () => {
          row.classList.remove('dragging');
          dragHandle.removeEventListener('pointermove', onPointerMove);
          dragHandle.removeEventListener('pointerup', onPointerUp);
          dragHandle.removeEventListener('pointercancel', onPointerUp);

          const orderedIds = [...container.querySelectorAll('.settings-cat-item')].map(
            (el) => el.dataset.id
          );
          triggerClick('tap');
          await storage.reorderCategories(orderedIds);
          renderSettingsCategories();
          renderTapCategories();
        };

        dragHandle.addEventListener('pointermove', onPointerMove);
        dragHandle.addEventListener('pointerup', onPointerUp);
        dragHandle.addEventListener('pointercancel', onPointerUp);
      });

      container.appendChild(row);
    });
  }

  function renderSettingsView() {
    const s = storage.state.settings;
    document.getElementById('setting-currency-label').textContent =
      `${s.currency} ${s.currencyName || 'Indian Rupee'}`;

    const budgetVal = Number(s.monthlyBudget) || 0;
    document.getElementById('setting-budget-label').textContent =
      budgetVal > 0 ? formatCurrency(budgetVal) : 'Not set';

    document.getElementById('setting-cycle-label').textContent =
      getOrdinal(Number(s.cycleStartDay) || 1);

    renderSettingsCategories();
  }

  // ==========================================================================
  // MODAL SHEETS (CATEGORY EDIT, EXPENSE EDIT, BUDGET, CURRENCY, GUIDES)
  // ==========================================================================
  function updateCategoryPreview() {
    const name = document.getElementById('cat-name-input').value.trim() || 'Category';
    const emoji = document.getElementById('cat-emoji-input').value.trim() || ui.editingCatEmoji || '🍔';
    const color = ui.editingCatColor || '#E06C65';

    const pill = document.getElementById('cat-live-preview');
    document.getElementById('cat-preview-emoji').textContent = emoji;
    document.getElementById('cat-preview-name').textContent = name;
    pill.style.setProperty('--pill-color', color);
    pill.style.setProperty('--pill-bg', hexToRgba(color, 0.16));
  }

  function openCategoryModal(category = null) {
    triggerClick('tap');
    ui.editingCategoryId = category ? category.id : null;
    ui.editingCatColor = category
      ? category.color
      : window.IOS_COLORS[storage.state.categories.length % window.IOS_COLORS.length].hex;
    ui.editingCatEmoji = category ? category.emoji : '☕';

    document.getElementById('cat-sheet-title').textContent = category ? 'Edit Category' : 'Add Category';
    document.getElementById('cat-name-input').value = category ? category.name : '';
    document.getElementById('cat-emoji-input').value = ui.editingCatEmoji;

    const emojiGrid = document.getElementById('emoji-grid-picker');
    emojiGrid.innerHTML = '';
    window.CURATED_EMOJIS.forEach((em) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `emoji-choice${em === ui.editingCatEmoji ? ' active' : ''}`;
      btn.textContent = em;
      btn.addEventListener('click', () => {
        ui.editingCatEmoji = em;
        document.getElementById('cat-emoji-input').value = em;
        emojiGrid.querySelectorAll('.emoji-choice').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        updateCategoryPreview();
      });
      emojiGrid.appendChild(btn);
    });

    const colorGrid = document.getElementById('color-swatch-grid');
    colorGrid.innerHTML = '';
    window.IOS_COLORS.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `color-choice${c.hex.toLowerCase() === ui.editingCatColor.toLowerCase() ? ' active' : ''}`;
      btn.style.background = c.hex;
      btn.addEventListener('click', () => {
        ui.editingCatColor = c.hex;
        colorGrid.querySelectorAll('.color-choice').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        updateCategoryPreview();
      });
      colorGrid.appendChild(btn);
    });

    updateCategoryPreview();
    document.getElementById('category-sheet-backdrop').classList.remove('hidden');
  }

  function updateEditTypeToggle() {
    const expBtn = document.getElementById('edit-type-expense');
    const credBtn = document.getElementById('edit-type-credit');
    const labelEl = document.getElementById('edit-type-label');
    const titleEl = document.getElementById('exp-sheet-title');
    if (!expBtn || !credBtn) return;

    const isLentMode = ui.editingExpenseCatId === 'cat_lent' && !ui.editingExpenseIsLentReturn;

    if (labelEl) {
      labelEl.textContent = isLentMode ? 'LENT DIRECTION' : 'TRANSACTION TYPE';
    }

    expBtn.textContent = isLentMode ? 'Owed to You' : 'Expense';
    credBtn.textContent = isLentMode ? 'You Owe' : '+ Credit (Added)';
    expBtn.classList.toggle('lent-owed-mode', isLentMode);
    credBtn.classList.toggle('lent-borrowed-mode', isLentMode);

    expBtn.classList.toggle('active', !ui.editingExpenseIsCredit);
    credBtn.classList.toggle('active', ui.editingExpenseIsCredit);
    if (titleEl) {
      if (isLentMode) {
        titleEl.textContent = ui.editingExpenseIsCredit ? 'Edit Borrowed (You Owe)' : 'Edit Lent (Owed to You)';
      } else {
        titleEl.textContent = ui.editingExpenseIsCredit ? 'Edit Credit (+)' : 'Edit Expense';
      }
    }
  }

  function openEditExpenseModal(expenseId) {
    const exp = storage.state.expenses.find((e) => e.id === expenseId);
    if (!exp) return;
    triggerClick('tap');

    ui.editingExpenseId = exp.id;
    ui.editingExpenseCatId = exp.categoryId;
    ui.editingExpenseIsLentReturn = Boolean(exp.isLentReturn);
    ui.editingExpenseIsCredit = exp.categoryId === 'cat_lent' && !exp.isLentReturn
      ? (exp.lentDirection === 'borrowed' || Boolean(exp.isCredit))
      : Boolean(exp.isCredit);
    updateEditTypeToggle();

    document.getElementById('edit-exp-amount').value = exp.amount;
    document.getElementById('edit-exp-note').value = exp.note || '';
    document.getElementById('edit-exp-datetime').value = toDatetimeLocal(exp.timestamp);

    const grid = document.getElementById('edit-exp-cat-grid');
    const renderPills = () => {
      grid.innerHTML = '';
      storage.state.categories.forEach((cat) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const isSel = cat.id === ui.editingExpenseCatId;
        btn.className = `tap-cat-pill${isSel ? ' selected' : ''}`;
        btn.style.setProperty('--pill-color', cat.color);
        btn.style.setProperty('--pill-bg', hexToRgba(cat.color, 0.16));
        btn.innerHTML = `<span>${cat.emoji}</span><span>${cat.name}</span>`;
        btn.addEventListener('click', () => {
          ui.editingExpenseCatId = cat.id;
          updateEditTypeToggle();
          renderPills();
        });
        grid.appendChild(btn);
      });
    };
    renderPills();

    document.getElementById('expense-sheet-backdrop').classList.remove('hidden');
  }

  function openGenericSheet({ title, bodyHTML, actionText = null, onAction = null }) {
    triggerClick('tap');
    document.getElementById('generic-sheet-title').textContent = title;
    const bodyEl = document.getElementById('generic-sheet-body');
    bodyEl.innerHTML = bodyHTML;

    const actionBtn = document.getElementById('generic-sheet-action');
    const newActionBtn = actionBtn.cloneNode(true);
    actionBtn.parentNode.replaceChild(newActionBtn, actionBtn);

    if (actionText && onAction) {
      newActionBtn.textContent = actionText;
      newActionBtn.classList.remove('hidden');
      newActionBtn.style.visibility = 'visible';
      newActionBtn.addEventListener('click', () => {
        onAction();
      });
    } else {
      newActionBtn.classList.remove('hidden');
      newActionBtn.style.visibility = 'hidden';
    }

    document.getElementById('generic-sheet-backdrop').classList.remove('hidden');
  }

  function closeGenericSheet() {
    document.getElementById('generic-sheet-backdrop').classList.add('hidden');
  }

  function openMonthlyBudgetSheet() {
    const current = Number(storage.state.settings.monthlyBudget) || '';
    openGenericSheet({
      title: 'Monthly Budget',
      bodyHTML: `
        <div class="sheet-field">
          <label class="sheet-label" for="modal-budget-input">MONTHLY BUDGET AMOUNT (LEAVE 0 FOR "NOT SET")</label>
          <input type="number" id="modal-budget-input" class="sheet-text-input large-num" placeholder="Not set" value="${current}" min="0" step="500" />
        </div>
        <button type="button" class="sheet-danger-btn" id="clear-budget-btn">Clear Budget (Not set)</button>
      `,
      actionText: 'Save',
      onAction: async () => {
        const val = Math.max(0, Number(document.getElementById('modal-budget-input').value) || 0);
        await storage.updateSettings({ monthlyBudget: val });
        closeGenericSheet();
        renderSettingsView();
        renderSpendingView();
        showToast(val > 0 ? `Budget set to ${formatCurrency(val)}` : 'Monthly budget cleared');
      }
    });

    const clearBtn = document.getElementById('clear-budget-btn');
    if (clearBtn) {
      clearBtn.addEventListener('click', async () => {
        await storage.updateSettings({ monthlyBudget: 0 });
        closeGenericSheet();
        renderSettingsView();
        renderSpendingView();
        showToast('Monthly budget set to Not set');
      });
    }
  }

  function openCycleStartSheet() {
    const current = Number(storage.state.settings.cycleStartDay) || 1;
    let optionsHTML = '<div style="display:grid; grid-template-columns: repeat(4, 1fr); gap:8px;">';
    for (let d = 1; d <= 28; d++) {
      const active = d === current;
      optionsHTML += `
        <button type="button" class="cycle-day-option" data-day="${d}" style="
          height:42px; border-radius:12px; font-weight:600; cursor:pointer;
          background:${active ? '#FFFFFF' : '#222226'};
          color:${active ? '#000000' : '#FFFFFF'};
        ">${getOrdinal(d)}</button>
      `;
    }
    optionsHTML += '</div>';

    openGenericSheet({
      title: 'Cycle starts on',
      bodyHTML: optionsHTML
    });

    document.querySelectorAll('.cycle-day-option').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const day = Number(btn.dataset.day) || 1;
        await storage.updateSettings({ cycleStartDay: day });
        closeGenericSheet();
        renderSettingsView();
        renderSpendingView();
        showToast(`Cycle resets on the ${getOrdinal(day)}`);
      });
    });
  }

  function openCurrencySheet() {
    const currencies = [
      { symbol: '₹', code: 'INR', name: 'Indian Rupee' },
      { symbol: '$', code: 'USD', name: 'US Dollar' },
      { symbol: '€', code: 'EUR', name: 'Euro' },
      { symbol: '£', code: 'GBP', name: 'British Pound' },
      { symbol: 'AED ', code: 'AED', name: 'UAE Dirham' },
      { symbol: '¥', code: 'JPY', name: 'Japanese Yen' },
      { symbol: 'A$', code: 'AUD', name: 'Australian Dollar' },
      { symbol: 'C$', code: 'CAD', name: 'Canadian Dollar' },
      { symbol: 'S$', code: 'SGD', name: 'Singapore Dollar' }
    ];

    const listHTML = currencies
      .map((c) => {
        const isCurrent = c.code === storage.state.settings.currencyCode;
        return `
          <button type="button" class="tappy-card-row currency-pick-row" data-symbol="${c.symbol}" data-code="${c.code}" data-name="${c.name}" style="background:#222226; border-radius:12px; margin-bottom:6px;">
            <span class="card-row-title">${c.symbol.trim()} — ${c.name} (${c.code})</span>
            <span style="color:var(--tappy-teal); font-weight:700;">${isCurrent ? '✓' : ''}</span>
          </button>
        `;
      })
      .join('');

    openGenericSheet({
      title: 'Select Currency',
      bodyHTML: `<div>${listHTML}</div>`
    });

    document.querySelectorAll('.currency-pick-row').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await storage.updateSettings({
          currency: btn.dataset.symbol,
          currencyCode: btn.dataset.code,
          currencyName: btn.dataset.name
        });
        closeGenericSheet();
        renderSettingsView();
        renderTapView();
        renderHistoryView();
        renderSpendingView();
        showToast(`Currency updated to ${btn.dataset.name}`);
      });
    });
  }

  function openCategoryDrilldownModal(category, items, totalAmount) {
    const rowsHTML = items
      .slice()
      .sort((a, b) => b.timestamp - a.timestamp)
      .map(
        (exp) => `
        <div class="expense-item-row drilldown-exp-row" data-id="${exp.id}">
          <div class="expense-item-left">
            <div class="expense-avatar-circle" style="background: ${exp.isCredit ? 'rgba(72, 199, 116, 0.2)' : hexToRgba(category.color, 0.2)}">
              ${category.emoji}
            </div>
            <div class="expense-text-col">
              <div class="expense-cat-title">
                <span>${exp.note || category.name}</span>
                ${exp.isCredit ? '<span class="credit-badge-pill">+ CREDIT</span>' : ''}
              </div>
              <div class="expense-note-sub">${formatDayGroupLabel(exp.timestamp)} • ${formatTime12h(exp.timestamp)}</div>
            </div>
          </div>
          <div class="expense-item-right">
            <div class="expense-amount-val${exp.isCredit ? ' credit-amount' : ''}">${exp.isCredit ? '+' : ''}${formatCurrency(exp.amount)}</div>
          </div>
        </div>
      `
      )
      .join('');

    const titleAmtStr = totalAmount < 0
      ? `+${formatCurrency(Math.abs(totalAmount))}`
      : formatCurrency(totalAmount);

    openGenericSheet({
      title: `${category.emoji} ${category.name} (${titleAmtStr})`,
      bodyHTML: `<div class="drilldown-list-card">${rowsHTML}</div>`
    });

    document.querySelectorAll('.drilldown-exp-row').forEach((row) => {
      row.addEventListener('click', () => {
        closeGenericSheet();
        openEditExpenseModal(row.dataset.id);
      });
    });
  }

  // ==========================================================================
  // iOS BACK TAP 3-STEP SHORTCUT FLOW
  // Step 1: "How much did you spend?" -> Step 2: "Choose a category" -> Step 3: "Add a note (optional)"
  // ==========================================================================
  function launchBackTapFlow() {
    triggerClick('tap');
    ui.backtapAmount = 0;
    ui.backtapCategoryId = null;

    const appContainer = document.querySelector('.app-container');
    if (appContainer) appContainer.classList.add('hidden');

    const overlay = document.getElementById('ios-backtap-overlay');
    const stepAmount = document.getElementById('backtap-step-amount');
    const stepCat = document.getElementById('backtap-step-category');
    const stepNote = document.getElementById('backtap-step-note');
    const amountInput = document.getElementById('backtap-amount-input');
    const noteInput = document.getElementById('backtap-note-input');

    amountInput.value = '';
    noteInput.value = '';

    stepAmount.classList.remove('hidden');
    stepCat.classList.add('hidden');
    stepNote.classList.add('hidden');
    overlay.classList.remove('hidden');

    setTimeout(() => {
      amountInput.focus();
    }, 60);
  }

  function closeBackTapFlow() {
    triggerClick('tap');
    document.getElementById('ios-backtap-overlay').classList.add('hidden');
    const appContainer = document.querySelector('.app-container');
    if (appContainer) appContainer.classList.remove('hidden');
    document.getElementById('backtap-amount-input').blur();
    document.getElementById('backtap-note-input').blur();
  }

  function advanceBackTapToCategory() {
    const rawVal = document.getElementById('backtap-amount-input').value.replace(/,/g, '').trim();
    const amount = parseFloat(rawVal);

    if (!amount || amount <= 0) {
      const box = document.querySelector('.shortcut-amount-box');
      box.style.outline = '1.5px solid #E05246';
      setTimeout(() => {
        box.style.outline = 'none';
      }, 450);
      document.getElementById('backtap-amount-input').focus();
      return;
    }

    triggerClick('tap');
    ui.backtapAmount = Math.round(amount * 100) / 100;
    document.getElementById('backtap-amount-input').blur();

    // Populate "Choose a category" list in exact user category order
    const listEl = document.getElementById('backtap-category-list');
    listEl.innerHTML = '';

    storage.state.categories.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'shortcut-cat-row';
      btn.innerHTML = `
        <span class="shortcut-cat-emoji">${cat.emoji}</span>
        <span>${cat.name}</span>
      `;
      btn.addEventListener('click', () => {
        advanceBackTapToNote(cat.id);
      });
      listEl.appendChild(btn);
    });

    document.getElementById('backtap-step-amount').classList.add('hidden');
    document.getElementById('backtap-step-category').classList.remove('hidden');
  }

  function advanceBackTapToNote(categoryId) {
    triggerClick('tap');
    ui.backtapCategoryId = categoryId;

    document.getElementById('backtap-step-category').classList.add('hidden');
    document.getElementById('backtap-step-note').classList.remove('hidden');

    const noteInput = document.getElementById('backtap-note-input');
    noteInput.value = '';
    setTimeout(() => {
      noteInput.focus();
    }, 60);
  }

  async function completeBackTapFlow() {
    if (!ui.backtapAmount || ui.backtapAmount <= 0) {
      closeBackTapFlow();
      return;
    }

    const note = document.getElementById('backtap-note-input').value.trim();
    const cat = getCategoryById(ui.backtapCategoryId);

    const saved = await storage.addExpense({
      amount: ui.backtapAmount,
      categoryId: cat.id,
      note,
      timestamp: Date.now()
    });

    triggerClick('save');
    closeBackTapFlow();
    renderTapView();
    renderHistoryView();
    renderSpendingView();

    const toastMsg = saved.isCredit
      ? `💚 +${formatCurrency(saved.amount)} credited in ${cat.name}`
      : saved.isLent
      ? `🤝 ${formatCurrency(saved.amount)} lent to ${saved.lentPerson || 'Someone'}`
      : `${cat.emoji} ${formatCurrency(saved.amount)} saved in ${cat.name}`;

    showToast(toastMsg, async () => {
      await storage.deleteExpense(saved.id);
      renderHistoryView();
      renderSpendingView();
    });
  }

  function openQuickLaunchGuide(type) {
    const baseUrl = window.location.origin;
    const devKey = encodeURIComponent(storage.deviceId);
    const categoriesApiUrl = `${baseUrl}/api/category-text?key=${devKey}`;
    const silentLogApiUrl = `${baseUrl}/api/log?key=${devKey}`;

    openGenericSheet({
      title: 'Popup-Only Back Tap Script Setup',
      bodyHTML: `
        <div style="display:flex; flex-direction:column; gap:12px; font-size:13.5px; color:#C8C8CE; line-height:1.45;">
          <div style="background:rgba(78, 205, 196, 0.12); border:1px solid rgba(78, 205, 196, 0.35); padding:12px; border-radius:14px; color:#E8FDFB; font-size:13px;">
            💡 <strong>Why did the full app open before?</strong><br/>
            In iOS Shortcuts, the <em>"Open URLs"</em> action launches the app window. To show <strong>ONLY the native popup over any app/Home Screen</strong> without opening the app, use <strong>"Get Contents of URL"</strong> at the end — it runs our connected background script silently!
          </div>

          <div style="background:#202024; padding:14px; border-radius:14px; display:flex; flex-direction:column; gap:8px;">
            <div style="font-weight:700; color:#FFF; font-size:14.5px;">iOS Shortcut Actions (Popup-Only Over Any App)</div>

            <p style="font-size:12.5px; color:#D8D8DF;">
              <strong>1. Ask for Input</strong> → Type: <code>Number</code>, Prompt: <code>How much did you spend?</code>
            </p>

            <p style="font-size:12.5px; color:#D8D8DF;">
              <strong>2. Get Contents of URL</strong> <em>(fetches your live reordered categories)</em> →<br/>
              <span style="font-family:monospace; font-size:11.5px; color:var(--tappy-teal); user-select:all; -webkit-user-select:all;">${categoriesApiUrl}</span><br/>
              Then add <strong>Split Text</strong> (by <code>New Lines</code>) → <strong>Choose from List</strong> (Prompt: <code>Choose a category</code>)
            </p>

            <p style="font-size:12.5px; color:#D8D8DF;">
              <strong>3. Ask for Input</strong> → Type: <code>Text</code>, Prompt: <code>Add a note (optional)</code> <em>(expand arrow → uncheck "Require Answer" if optional)</em>
            </p>

            <p style="font-size:12.5px; color:#D8D8DF;">
              <strong>4. Get Contents of URL</strong> <em>(saves silently to the app without opening it!)</em> →<br/>
              Tap <strong>Show More</strong> → Method: <strong>POST</strong> → Request Body: <strong>JSON</strong>:<br/>
              • <code>amount</code> = <em>Provided Input (from Step 1)</em><br/>
              • <code>cat</code> = <em>Chosen Item (from Step 2)</em><br/>
              • <code>note</code> = <em>Provided Input (from Step 3)</em>
            </p>

            <div style="background:#141416; padding:9px 11px; border-radius:10px; font-family:monospace; font-size:11.5px; color:var(--tappy-teal); word-break:break-all; user-select:all; -webkit-user-select:all;">
              ${silentLogApiUrl}
            </div>

            <div style="display:flex; gap:8px; margin-top:4px;">
              <button type="button" id="copy-silent-api-btn" style="flex:1; height:40px; border-radius:10px; background:var(--tappy-teal); color:#000; font-weight:700; font-size:13px; cursor:pointer;">
                Copy Script URL (/api/log)
              </button>
              <button type="button" id="copy-cat-api-btn" style="flex:1; height:40px; border-radius:10px; background:#2C2C32; color:#FFF; font-weight:600; font-size:12.5px; cursor:pointer;">
                Copy Categories URL
              </button>
            </div>
          </div>

          <button type="button" id="run-backtap-flow-now" style="height:44px; border-radius:12px; background:#222226; color:#FFF; font-weight:600; font-size:14px; cursor:pointer;">
            ⚡ Test Popup Flow Inside App
          </button>
        </div>
      `
    });

    const runBtn = document.getElementById('run-backtap-flow-now');
    if (runBtn) {
      runBtn.addEventListener('click', () => {
        closeGenericSheet();
        document.getElementById('view-settings').classList.add('hidden');
        launchBackTapFlow();
      });
    }

    const copyLogBtn = document.getElementById('copy-silent-api-btn');
    if (copyLogBtn) {
      copyLogBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(silentLogApiUrl);
          showToast('Copied /api/log script URL!');
        } catch (_) {
          showToast('Tap and hold the URL box to copy');
        }
      });
    }

    const copyCatBtn = document.getElementById('copy-cat-api-btn');
    if (copyCatBtn) {
      copyCatBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(categoriesApiUrl);
          showToast('Copied /api/categories-text URL!');
        } catch (_) {
          showToast('Tap and hold the URL box to copy');
        }
      });
    }
  }

  function openICloudBackupSheet() {
    openGenericSheet({
      title: 'iCloud & On-Device Backup',
      bodyHTML: `
        <p style="font-size:14px; color:#A0A0A8; line-height:1.45;">
          Your expenses are automatically saved on your iPhone (IndexedDB + LocalStorage). You can also save a backup file to <strong>iCloud Drive</strong> or restore from a backup file:
        </p>
        <button type="button" id="sheet-export-json" style="height:46px; border-radius:13px; background:var(--tappy-teal); color:#000; font-weight:700; font-size:15px; cursor:pointer;">
          Save Backup to iCloud Drive (.JSON)
        </button>
        <label for="sheet-import-json" style="height:46px; border-radius:13px; background:#222226; color:#FFF; font-weight:600; font-size:15px; display:flex; align-items:center; justify-content:center; cursor:pointer;">
          Restore from iCloud Backup File
          <input type="file" id="sheet-import-json" accept=".json,application/json" class="hidden" />
        </label>
      `
    });

    document.getElementById('sheet-export-json').addEventListener('click', () => {
      const payload = {
        app: 'Tappy iOS Expense Tracker',
        exportedAt: new Date().toISOString(),
        ...storage.state
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `tappy-icloud-backup.json`;
      a.click();
      URL.revokeObjectURL(url);
      closeGenericSheet();
      showToast('Backup file downloaded');
    });

    document.getElementById('sheet-import-json').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          if (Array.isArray(parsed.categories) && Array.isArray(parsed.expenses)) {
            storage.state.categories = parsed.categories;
            storage.state.expenses = parsed.expenses;
            if (parsed.settings) {
              storage.state.settings = { ...storage.state.settings, ...parsed.settings };
            }
            await storage.saveState();
            closeGenericSheet();
            renderSettingsView();
            renderTapView();
            renderHistoryView();
            renderSpendingView();
            showToast(`Restored ${parsed.expenses.length} expenses`);
          }
        } catch (_) {
          showToast('Invalid backup file');
        }
      };
      reader.readAsText(file);
    });
  }

  function exportToCSV() {
    const rows = [['Date', 'Time', 'Category', 'Amount', 'Currency', 'Note', 'Type']];
    const pad = (n) => String(n).padStart(2, '0');

    storage.state.expenses.forEach((e) => {
      const cat = getCategoryById(e.categoryId);
      const d = new Date(e.timestamp);
      const dateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      const safeCat = `"${cat.name.replace(/"/g, '""')}"`;
      const safeNote = `"${(e.note || '').replace(/"/g, '""')}"`;
      rows.push([
        dateStr,
        timeStr,
        safeCat,
        Number(e.amount).toFixed(2),
        storage.state.settings.currencyCode || 'INR',
        safeNote,
        e.isCredit ? 'Credit' : 'Debit'
      ]);
    });

    const csv = rows.map((r) => r.join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tappy-expenses.csv';
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported expenses to CSV');
  }

  async function checkUrlShortcutParams() {
    const params = new URLSearchParams(window.location.search);

    if (params.has('shortcut') || params.has('backtap') || window.location.hash === '#shortcut') {
      window.history.replaceState({}, document.title, window.location.origin + window.location.pathname);
      launchBackTapFlow();
      return;
    }

    if (params.has('tab')) {
      const t = params.get('tab');
      if (['history', 'tap', 'analytics'].includes(t)) switchTab(t);
    }

    if (params.has('add')) {
      const amt = parseFloat(params.get('add'));
      const catQuery = (params.get('cat') || '').toLowerCase();
      const note = params.get('note') || '';

      if (amt > 0) {
        const matched =
          storage.state.categories.find(
            (c) =>
              c.name.toLowerCase().includes(catQuery) ||
              catQuery.includes(c.name.toLowerCase())
          ) || storage.state.categories[0];

        const saved = await storage.addExpense({
          amount: amt,
          categoryId: matched.id,
          note,
          timestamp: Date.now()
        });

        window.history.replaceState({}, document.title, window.location.origin + window.location.pathname);
        renderTapView();
        renderHistoryView();
        renderSpendingView();
        showToast(`${matched.emoji} ${formatCurrency(saved.amount)} saved in ${matched.name}`, async () => {
          await storage.deleteExpense(saved.id);
          renderHistoryView();
          renderSpendingView();
        });
      }
    }
  }

  // ==========================================================================
  // EVENT LISTENERS & INITIALIZATION
  // ==========================================================================
  function bindEvents() {
    // Bottom 3 Tabs
    document.querySelectorAll('.tappy-tab-bar .tappy-tab-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.target));
    });

    // Toast Undo
    document.getElementById('tappy-toast-undo').addEventListener('click', async () => {
      if (ui.lastUndoFn) {
        const fn = ui.lastUndoFn;
        ui.lastUndoFn = null;
        await fn();
        document.getElementById('tappy-toast').classList.remove('visible');
      }
    });

    // Top-Right Sliders Icon -> Open Settings Overlay
    document.querySelectorAll('.open-settings-btn').forEach((btn) => {
      btn.addEventListener('click', openSettingsOverlay);
    });

    // Settings Back Button
    document.getElementById('close-settings-btn').addEventListener('click', closeSettingsOverlay);

    // TAP SCREEN: Date Row
    document.getElementById('date-btn-today').addEventListener('click', () => {
      triggerClick('tap');
      ui.dateMode = 'today';
      renderTapDateRow();
    });

    document.getElementById('date-btn-yesterday').addEventListener('click', () => {
      triggerClick('tap');
      ui.dateMode = 'yesterday';
      renderTapDateRow();
    });

    document.getElementById('native-date-picker').addEventListener('change', (e) => {
      if (e.target.value) {
        ui.dateMode = 'custom';
        ui.customDateStr = e.target.value;
        renderTapDateRow();
      }
    });

    // TAP SCREEN: Credit Toggle Pill
    document.getElementById('tap-credit-btn').addEventListener('click', () => {
      triggerClick('tap');
      ui.isCredit = !ui.isCredit;
      renderTapAmount();
    });

    // TAP SCREEN: Keypad Keys & Save
    document.querySelectorAll('#tap-keypad .tap-key').forEach((btn) => {
      btn.addEventListener('click', () => handleKeypadInput(btn.dataset.key));
    });

    document.getElementById('tap-save-btn').addEventListener('click', saveTapExpense);

    // Hardware Keyboard Support on Tap Screen
    window.addEventListener('keydown', (e) => {
      if (ui.activeTab !== 'tap') return;
      if (!document.getElementById('view-settings').classList.contains('hidden')) return;
      const tag = document.activeElement ? document.activeElement.tagName : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        if (e.key === 'Enter' && document.activeElement.id === 'tap-note-input') {
          document.activeElement.blur();
          saveTapExpense();
        }
        return;
      }

      if (/^\d$/.test(e.key) || e.key === '.') {
        e.preventDefault();
        handleKeypadInput(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleKeypadInput('backspace');
      } else if (e.key === 'Enter') {
        e.preventDefault();
        saveTapExpense();
      }
    });

    // HISTORY SCREEN: Filter Pills (Today | This Week | This Month | All)
    document.querySelectorAll('#history-filter-pills .tappy-filter-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        triggerClick('tap');
        ui.historyRange = btn.dataset.range;
        renderHistoryView();
      });
    });

    // SPENDING SCREEN: Period Pills (Week | Month | Year)
    document.querySelectorAll('#spending-period-pills .spending-period-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        triggerClick('tap');
        ui.spendingPeriod = btn.dataset.period;
        renderSpendingView();
      });
    });

    document.getElementById('budget-left-card').addEventListener('click', openMonthlyBudgetSheet);

    const spendingLentBtn = document.getElementById('spending-lent-banner');
    if (spendingLentBtn) {
      spendingLentBtn.addEventListener('click', () => {
        ui.historyRange = 'lent';
        switchTab('history');
      });
    }

    // SETTINGS SCREEN: Row Actions
    document.getElementById('setting-currency-btn').addEventListener('click', openCurrencySheet);
    document.getElementById('setting-language-btn').addEventListener('click', () => {
      showToast('Language: Automatic (English)');
    });
    document.getElementById('setting-pro-btn').addEventListener('click', () => {
      showToast('✨ All Tappy Pro features are unlocked & free!');
    });
    document.getElementById('setting-restore-btn').addEventListener('click', () => {
      showToast('✓ Tappy Pro active');
    });
    document.getElementById('setting-budget-btn').addEventListener('click', openMonthlyBudgetSheet);
    document.getElementById('setting-cycle-btn').addEventListener('click', openCycleStartSheet);
    document.getElementById('settings-add-category-btn').addEventListener('click', () => openCategoryModal(null));

    document.querySelectorAll('.ql-teal-pill').forEach((btn) => {
      btn.addEventListener('click', () => openQuickLaunchGuide(btn.dataset.guide));
    });

    document.getElementById('setting-icloud-btn').addEventListener('click', openICloudBackupSheet);
    document.getElementById('export-csv-btn').addEventListener('click', exportToCSV);

    document.getElementById('import-csv-input').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const count = await storage.importTappyCSV(ev.target.result);
        renderHistoryView();
        renderSpendingView();
        showToast(count > 0 ? `Imported ${count} expenses from CSV` : 'No valid rows found in CSV');
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    document.getElementById('clear-all-data-btn').addEventListener('click', async () => {
      const backup = [...storage.state.expenses];
      const prevDeleted = [...(storage.state.deletedIds || [])];
      storage.state.deletedIds = Array.from(
        new Set([...prevDeleted, ...backup.map((e) => e.id)])
      );
      storage.state.expenses = [];
      await storage.saveState();
      renderHistoryView();
      renderSpendingView();
      showToast('All expenses cleared', async () => {
        storage.state.deletedIds = prevDeleted;
        storage.state.expenses = backup;
        await storage.saveState();
        renderHistoryView();
        renderSpendingView();
      });
    });

    document.getElementById('rate-app-btn').addEventListener('click', () => {
      showToast('❤️ Thank you for loving Tappy!');
    });
    document.getElementById('share-feedback-btn').addEventListener('click', () => {
      showToast('Feedback saved — thank you!');
    });

    document.getElementById('reset-demo-btn').addEventListener('click', async () => {
      storage.state.categories = [...window.DEFAULT_CATEGORIES];
      storage.seedExactScreenshotExpenses();
      await storage.saveState();
      renderSettingsView();
      renderTapView();
      renderHistoryView();
      renderSpendingView();
      showToast('Restored Tappy screenshot sample data');
    });

    // CATEGORY MODAL SHEET
    document.getElementById('cat-sheet-cancel').addEventListener('click', () => {
      document.getElementById('category-sheet-backdrop').classList.add('hidden');
    });
    document.getElementById('cat-name-input').addEventListener('input', updateCategoryPreview);
    document.getElementById('cat-emoji-input').addEventListener('input', (e) => {
      if (e.target.value.trim()) ui.editingCatEmoji = e.target.value.trim();
      updateCategoryPreview();
    });
    document.getElementById('cat-sheet-save').addEventListener('click', async () => {
      const name = document.getElementById('cat-name-input').value.trim() || 'Category';
      const emoji = document.getElementById('cat-emoji-input').value.trim() || ui.editingCatEmoji || '🍔';
      const saved = await storage.saveCategory({
        id: ui.editingCategoryId,
        name,
        emoji,
        color: ui.editingCatColor
      });
      triggerClick('save');
      document.getElementById('category-sheet-backdrop').classList.add('hidden');
      renderSettingsCategories();
      renderTapCategories();
      renderHistoryView();
      renderSpendingView();
      showToast(`Saved ${saved.emoji} ${saved.name}`);
    });

    // EDIT EXPENSE MODAL SHEET
    document.getElementById('edit-type-expense').addEventListener('click', () => {
      triggerClick('tap');
      ui.editingExpenseIsCredit = false;
      updateEditTypeToggle();
    });
    document.getElementById('edit-type-credit').addEventListener('click', () => {
      triggerClick('tap');
      ui.editingExpenseIsCredit = true;
      updateEditTypeToggle();
    });
    document.getElementById('exp-sheet-cancel').addEventListener('click', () => {
      document.getElementById('expense-sheet-backdrop').classList.add('hidden');
    });
    document.getElementById('exp-sheet-save').addEventListener('click', async () => {
      if (!ui.editingExpenseId) return;
      const amount = parseFloat(document.getElementById('edit-exp-amount').value);
      const note = document.getElementById('edit-exp-note').value.trim();
      const dtVal = document.getElementById('edit-exp-datetime').value;
      const timestamp = dtVal ? new Date(dtVal).getTime() : Date.now();
      if (!amount || amount <= 0) return;

      const existingExp = storage.state.expenses.find((e) => e.id === ui.editingExpenseId);
      const isLentReturn = Boolean(existingExp && existingExp.isLentReturn);
      const isLentTracker = ui.editingExpenseCatId === 'cat_lent' && !isLentReturn;
      const lentDirection = isLentTracker
        ? (ui.editingExpenseIsCredit ? 'borrowed' : 'lent')
        : (isLentReturn ? existingExp.lentDirection : null);

      const updates = {
        amount,
        categoryId: ui.editingExpenseCatId,
        note,
        isCredit: ui.editingExpenseIsCredit,
        isLent: isLentTracker,
        timestamp
      };

      if (isLentTracker) {
        updates.lentDirection = lentDirection;
        updates.lentPerson = note || (existingExp && existingExp.lentPerson) || 'Someone';
        if (!existingExp || !existingExp.lentStatus) {
          updates.lentStatus = 'owed';
          updates.lentReturnedAmount = 0;
          updates.lentReturns = [];
        }
      } else if (!isLentReturn) {
        updates.lentDirection = null;
        updates.lentStatus = null;
      }

      await storage.updateExpense(ui.editingExpenseId, updates);
      triggerClick('save');
      document.getElementById('expense-sheet-backdrop').classList.add('hidden');
      renderHistoryView();
      renderSpendingView();
      renderTapPendingLentBar();
      const toastMsg = isLentTracker
        ? (lentDirection === 'borrowed' ? '🤝 Updated to You Owe' : '🤝 Updated to Owed to You')
        : (ui.editingExpenseIsCredit ? '💚 Credit updated' : 'Expense updated');
      showToast(toastMsg);
    });

    document.getElementById('exp-sheet-delete').addEventListener('click', () => {
      const exp = storage.state.expenses.find((e) => e.id === ui.editingExpenseId);
      document.getElementById('expense-sheet-backdrop').classList.add('hidden');
      if (exp) deleteExpenseWithUndo(exp);
    });

    // GENERIC SHEET CLOSE
    document.getElementById('generic-sheet-close').addEventListener('click', closeGenericSheet);

    // BACK-TAP 3-STEP SHORTCUT OVERLAY EVENTS
    document.getElementById('backtap-amount-cancel').addEventListener('click', closeBackTapFlow);
    document.getElementById('backtap-amount-done').addEventListener('click', advanceBackTapToCategory);
    document.getElementById('backtap-note-cancel').addEventListener('click', closeBackTapFlow);
    document.getElementById('backtap-note-done').addEventListener('click', completeBackTapFlow);

    document.getElementById('backtap-amount-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        advanceBackTapToCategory();
      } else if (e.key === 'Escape') {
        closeBackTapFlow();
      }
    });

    document.getElementById('backtap-note-input').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        completeBackTapFlow();
      } else if (e.key === 'Escape') {
        closeBackTapFlow();
      }
    });

    // Backdrop tap closes modals
    ['category-sheet-backdrop', 'expense-sheet-backdrop', 'generic-sheet-backdrop'].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener('click', (e) => {
        if (e.target === el) el.classList.add('hidden');
      });
    });
  }

  async function init() {
    await storage.init();
    ui.selectedCategoryId = storage.state.categories[0] ? storage.state.categories[0].id : null;
    bindEvents();
    renderTapView();
    renderHistoryView();
    renderSpendingView();
    await checkUrlShortcutParams();

    // Auto-sync silent Back-Tap logs from /api/state whenever app focuses or polls
    const syncSilentLogs = async () => {
      const updated = await storage.syncFromServer();
      if (updated) {
        renderHistoryView();
        renderSpendingView();
      }
    };

    window.addEventListener('focus', syncSilentLogs);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') syncSilentLogs();
    });
    setInterval(syncSilentLogs, 3000);

    // Enforce Portrait Mode Lock on iOS / Mobile Landscape Rotation
    const enforcePortraitLock = () => {
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('portrait-primary').catch(() => {});
      }
      const angle =
        (screen.orientation && typeof screen.orientation.angle === 'number')
          ? screen.orientation.angle
          : (typeof window.orientation === 'number' ? window.orientation : 0);

      if (angle === 90) {
        document.documentElement.style.setProperty('--portrait-lock-angle', '-90deg');
      } else if (angle === -90 || angle === 270) {
        document.documentElement.style.setProperty('--portrait-lock-angle', '90deg');
      }
      // Note: Do NOT reset --portrait-lock-angle to 0deg when returning to portrait;
      // keeping it at +/-90deg prevents a 1-frame snap while @media (orientation: landscape) unmatches.
    };

    enforcePortraitLock();
    window.addEventListener('orientationchange', enforcePortraitLock);
    window.addEventListener('resize', enforcePortraitLock);
    if (screen.orientation && screen.orientation.addEventListener) {
      screen.orientation.addEventListener('change', enforcePortraitLock);
    }

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(() => {});
      });
    }
  }

  init();
})();
