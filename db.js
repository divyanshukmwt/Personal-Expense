/**
 * Tappy — Daily Expense Tracker (Exact 1:1 iOS App Store UI & On-Device Storage)
 * Dual-persisted in IndexedDB + LocalStorage Mirror
 */

const DB_NAME = 'TappyExactIOSDB_v4';
const DB_VERSION = 4;
const LS_KEY = 'tappy_exact_ios_state_v4';
const DEVICE_ID_KEY = 'tappy_private_device_id_v1';

const IOS_COLORS = [
  { name: 'Food Coral', hex: '#E06C65' },
  { name: 'Transport Teal', hex: '#3EC1B2' },
  { name: 'Shopping Pink', hex: '#E8649A' },
  { name: 'Entertainment Purple', hex: '#A472E8' },
  { name: 'Health Green', hex: '#48C774' },
  { name: 'Personal Blue', hex: '#5A9EE8' },
  { name: 'Other Slate', hex: '#8FA3BF' },
  { name: 'EMI Amber', hex: '#E8A84E' },
  { name: 'Sunset Orange', hex: '#FF9F0A' },
  { name: 'Coral Red', hex: '#FF453A' },
  { name: 'Sky Cyan', hex: '#64D2FF' },
  { name: 'Golden Yellow', hex: '#FFD60A' }
];

const CURATED_EMOJIS = [
  '🍔', '🚕', '🛍️', '🎬', '💊', '👤', '✨', '🧾',
  '🤝', '☕', '🛒', '📱', '✈️', '🏠', '⚡', '🎁',
  '🏋️', '📚', '🍕', '🍜', '⛽', '🚇', '🎮', '💇',
  '🐾', '🍷', '🍰', '💻', '🎵', '🏥', '👟'
];

// Default categories including dedicated Lent category
const DEFAULT_CATEGORIES = [
  { id: 'cat_food', name: 'Food', emoji: '🍔', color: '#E06C65', order: 0 },
  { id: 'cat_transport', name: 'Transport', emoji: '🚕', color: '#3EC1B2', order: 1 },
  { id: 'cat_shopping', name: 'Shopping', emoji: '🛍️', color: '#E8649A', order: 2 },
  { id: 'cat_entertainment', name: 'Entertainment', emoji: '🎬', color: '#A472E8', order: 3 },
  { id: 'cat_health', name: 'Health', emoji: '💊', color: '#48C774', order: 4 },
  { id: 'cat_personal', name: 'Personal', emoji: '👤', color: '#5A9EE8', order: 5 },
  { id: 'cat_other', name: 'Other', emoji: '✨', color: '#8FA3BF', order: 6 },
  { id: 'cat_emi', name: 'EMI', emoji: '🧾', color: '#E8A84E', order: 7 },
  { id: 'cat_lent', name: 'Lent', emoji: '🤝', color: '#FF9F0A', order: 8 }
];

const DEFAULT_SETTINGS = {
  currency: '₹',
  currencyCode: 'INR',
  currencyName: 'Indian Rupee',
  language: 'Automatic (English)',
  monthlyBudget: 0, // 0 = "Not set"
  cycleStartDay: 1,
  haptics: true
};

// No hardcoded initial CSV data — app uses live on-device & imported expenses only
const INITIAL_CSV_EXPENSES = [];

class TappyStorage {
  constructor() {
    this.db = null;
    this.deviceId = this.getOrCreateDeviceId();
    this.state = {
      categories: [...DEFAULT_CATEGORIES],
      expenses: [],
      deletedIds: [],
      settings: { ...DEFAULT_SETTINGS }
    };
  }

  getOrCreateDeviceId() {
    try {
      let id = localStorage.getItem(DEVICE_ID_KEY);
      if (!id) {
        id = 'dev_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
        localStorage.setItem(DEVICE_ID_KEY, id);
      }
      return id;
    } catch (_) {
      return 'dev_local_' + Math.random().toString(36).slice(2, 9);
    }
  }

  async init() {
    // Clean up older cache versions so fresh dataset loads cleanly
    try {
      ['tappy_ios_state_v1', 'tappy_exact_ios_state_v2', 'tappy_exact_ios_state_v3'].forEach((k) => {
        localStorage.removeItem(k);
      });
    } catch (_) {}

    const rawMirror = localStorage.getItem(LS_KEY);
    let mirrorLoaded = false;

    if (rawMirror) {
      try {
        const parsed = JSON.parse(rawMirror);
        if (parsed && Array.isArray(parsed.categories) && Array.isArray(parsed.expenses)) {
          this.state.categories = parsed.categories.sort((a, b) => a.order - b.order);
          this.state.expenses = parsed.expenses.sort((a, b) => b.timestamp - a.timestamp);
          this.state.deletedIds = Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [];
          this.state.settings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
          mirrorLoaded = true;
        }
      } catch (e) {
        console.warn('LocalStorage mirror parse warning:', e);
      }
    }

    if (navigator.storage && navigator.storage.persist) {
      try {
        await navigator.storage.persist();
      } catch (_) {}
    }

    try {
      this.db = await this.openIndexedDB();
      const idbData = await this.readAllFromIDB();

      if (idbData.categories.length > 0 || idbData.expenses.length > 0) {
        this.state.categories = idbData.categories.sort((a, b) => a.order - b.order);
        this.state.expenses = idbData.expenses.sort((a, b) => b.timestamp - a.timestamp);
        if (Array.isArray(idbData.deletedIds) && idbData.deletedIds.length > 0) {
          this.state.deletedIds = Array.from(new Set([...(this.state.deletedIds || []), ...idbData.deletedIds]));
        }
        if (idbData.settings) {
          this.state.settings = { ...DEFAULT_SETTINGS, ...idbData.settings };
        }
        this.syncMirror();
      } else if (mirrorLoaded) {
        await this.writeAllToIDB();
      } else {
        this.seedExactScreenshotExpenses();
        await this.writeAllToIDB();
        this.syncMirror();
      }
    } catch (err) {
      if (!mirrorLoaded) {
        this.seedExactScreenshotExpenses();
        this.syncMirror();
      }
    }

    // Ensure existing users automatically receive the dedicated "🤝 Lent" category once
    this.ensureLentCategory();

    // 4. Sync any background Back-Tap expenses from /api/state
    await this.syncFromServer();

    return this.state;
  }

  ensureLentCategory() {
    const hasLent = this.state.categories.some((c) => c.id === 'cat_lent');
    const migratedKey = 'tappy_lent_cat_added_v1';
    if (!hasLent && !localStorage.getItem(migratedKey)) {
      this.state.categories.push({
        id: 'cat_lent',
        name: 'Lent',
        emoji: '🤝',
        color: '#FF9F0A',
        order: this.state.categories.length
      });
      try {
        localStorage.setItem(migratedKey, '1');
      } catch (_) {}
      this.syncMirror();
      this.writeAllToIDB();
    }
  }

  async syncFromServer() {
    try {
      const res = await fetch(`./api/state?key=${encodeURIComponent(this.deviceId)}`, {
        cache: 'no-store',
        headers: { 'X-Device-Id': this.deviceId }
      });
      if (!res.ok) return false;
      const serverState = await res.json();
      if (!serverState || !Array.isArray(serverState.expenses)) return false;

      if (!Array.isArray(this.state.deletedIds)) {
        this.state.deletedIds = [];
      }
      if (Array.isArray(serverState.deletedIds)) {
        serverState.deletedIds.forEach((id) => {
          if (!this.state.deletedIds.includes(id)) {
            this.state.deletedIds.push(id);
          }
        });
      }

      const deletedSet = new Set(this.state.deletedIds);
      const localMap = new Map(this.state.expenses.map((e) => [e.id, e]));
      let addedNew = false;
      const ackIds = [];

      serverState.expenses.forEach((se) => {
        ackIds.push(se.id);
        if (deletedSet.has(se.id)) return;
        if (!localMap.has(se.id)) {
          localMap.set(se.id, se);
          addedNew = true;
        }
      });

      if (ackIds.length > 0) {
        // Acknowledge receipt so server clears queued shortcut items after saving to this iPhone
        this.pushToServer(ackIds);
      }

      if (addedNew) {
        this.state.expenses = Array.from(localMap.values()).sort((a, b) => b.timestamp - a.timestamp);
        this.syncMirror();
        await this.writeAllToIDB();
        return true;
      }
    } catch (_) {
      // Offline mode — continue using IndexedDB + LocalStorage
    }
    return false;
  }

  async pushToServer(ackIds = []) {
    try {
      // Never upload local expenses to the server — only sync this device's categories, settings & ackIds
      await fetch(`./api/state?key=${encodeURIComponent(this.deviceId)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Id': this.deviceId
        },
        body: JSON.stringify({
          deviceId: this.deviceId,
          categories: this.state.categories,
          settings: this.state.settings,
          deletedIds: this.state.deletedIds || [],
          ackIds
        })
      });
    } catch (_) {}
  }

  openIndexedDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error('IndexedDB not supported'));
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('expenses')) {
          const expStore = db.createObjectStore('expenses', { keyPath: 'id' });
          expStore.createIndex('timestamp', 'timestamp', { unique: false });
          expStore.createIndex('categoryId', 'categoryId', { unique: false });
        }
        if (!db.objectStoreNames.contains('categories')) {
          db.createObjectStore('categories', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  readAllFromIDB() {
    return new Promise((resolve, reject) => {
      if (!this.db) return resolve({ categories: [], expenses: [], deletedIds: [], settings: null });
      const tx = this.db.transaction(['categories', 'expenses', 'meta'], 'readonly');
      const catReq = tx.objectStore('categories').getAll();
      const expReq = tx.objectStore('expenses').getAll();
      const metaReq = tx.objectStore('meta').get('settings');
      const delReq = tx.objectStore('meta').get('deletedIds');

      tx.oncomplete = () => {
        resolve({
          categories: catReq.result || [],
          expenses: expReq.result || [],
          deletedIds: delReq.result ? delReq.result.value : [],
          settings: metaReq.result ? metaReq.result.value : null
        });
      };
      tx.onerror = () => reject(tx.error);
    });
  }

  writeAllToIDB() {
    return new Promise((resolve) => {
      if (!this.db) return resolve();
      try {
        const tx = this.db.transaction(['categories', 'expenses', 'meta'], 'readwrite');
        const catStore = tx.objectStore('categories');
        const expStore = tx.objectStore('expenses');
        const metaStore = tx.objectStore('meta');

        catStore.clear();
        expStore.clear();

        this.state.categories.forEach((c) => catStore.put(c));
        this.state.expenses.forEach((e) => expStore.put(e));
        metaStore.put({ key: 'settings', value: this.state.settings });
        metaStore.put({ key: 'deletedIds', value: this.state.deletedIds || [] });

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (_) {
        resolve();
      }
    });
  }

  syncMirror() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(this.state));
    } catch (_) {}
  }

  async saveState() {
    this.syncMirror();
    await this.writeAllToIDB();
    this.pushToServer();
  }

  async addExpense({
    amount,
    categoryId,
    note = '',
    isCredit = false,
    isLentReturn = false,
    linkedLentId = null,
    lentPerson = '',
    lentDirection = null,
    timestamp = Date.now()
  }) {
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) return null;

    const resolvedCatId = categoryId || (this.state.categories[0] && this.state.categories[0].id) || 'cat_food';
    const isLentTrackerEntry = resolvedCatId === 'cat_lent' && !isLentReturn;
    const resolvedDirection = isLentTrackerEntry
      ? (lentDirection || (isCredit ? 'borrowed' : 'lent'))
      : null;
    const cleanNote = String(note || '').trim();

    const expense = {
      id: 'exp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
      amount: Math.round(numAmount * 100) / 100,
      categoryId: resolvedCatId,
      note: cleanNote,
      isCredit: Boolean(isCredit),
      isLent: isLentTrackerEntry,
      lentDirection: resolvedDirection, // 'lent' (they owe you) | 'borrowed' (you owe them)
      isLentReturn: Boolean(isLentReturn),
      linkedLentId: linkedLentId || null,
      lentPerson: isLentTrackerEntry ? (String(lentPerson || cleanNote || 'Someone').trim()) : (lentPerson || ''),
      lentStatus: isLentTrackerEntry ? 'owed' : null,
      lentReturnedAmount: isLentTrackerEntry ? 0 : null,
      lentReturnedAt: null,
      lentReturns: isLentTrackerEntry ? [] : null,
      timestamp: Number(timestamp) || Date.now(),
      createdAt: Date.now()
    };

    this.state.expenses.unshift(expense);
    this.state.expenses.sort((a, b) => b.timestamp - a.timestamp);
    await this.saveState();
    return expense;
  }

  async recordLentRepayment(lentExpenseId, returnAmount, returnNote = '', customTimestamp = Date.now()) {
    const idx = this.state.expenses.findIndex((e) => e.id === lentExpenseId);
    if (idx === -1) return null;

    const lentExp = this.state.expenses[idx];
    const amt = Math.round(Number(returnAmount) * 100) / 100;
    if (!amt || amt <= 0) return null;

    const alreadyReturned = Number(lentExp.lentReturnedAmount) || 0;
    const nextReturned = Math.round((alreadyReturned + amt) * 100) / 100;
    const isFullySettled = nextReturned >= lentExp.amount - 0.005;
    const actionTs = Number(customTimestamp) || Date.now();
    const personName = lentExp.lentPerson || lentExp.note || 'Someone';
    const isBorrowed = lentExp.lentDirection === 'borrowed';

    const returnRecord = {
      id: 'ret_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
      amount: amt,
      timestamp: actionTs,
      note: String(returnNote || '').trim()
    };

    lentExp.isLent = true;
    lentExp.lentDirection = isBorrowed ? 'borrowed' : 'lent';
    lentExp.lentPerson = personName;
    lentExp.lentReturnedAmount = Math.min(lentExp.amount, nextReturned);
    lentExp.lentStatus = isFullySettled ? 'settled' : 'owed';
    if (isFullySettled) {
      lentExp.lentReturnedAt = actionTs;
    }
    if (!Array.isArray(lentExp.lentReturns)) {
      lentExp.lentReturns = [];
    }
    lentExp.lentReturns.push(returnRecord);

    // Clean note: avoid duplicating personName if user left person's name in note box
    const cleanRetNote = String(returnNote || '').trim();
    const extraNote = cleanRetNote && cleanRetNote.toLowerCase() !== personName.toLowerCase()
      ? ` • ${cleanRetNote}`
      : '';

    const returnEntry = {
      id: 'exp_ret_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      amount: amt,
      categoryId: 'cat_lent',
      note: isBorrowed ? `Paid back to ${personName}${extraNote}` : `Returned by ${personName}${extraNote}`,
      isCredit: !isBorrowed, // Receiving back = credit (+); paying back = outgoing
      isLent: false,
      lentDirection: isBorrowed ? 'paid_back' : 'received_back',
      isLentReturn: true,
      linkedLentId: lentExp.id,
      lentPerson: personName,
      timestamp: actionTs,
      createdAt: Date.now()
    };

    this.state.expenses.unshift(returnEntry);
    this.state.expenses.sort((a, b) => b.timestamp - a.timestamp);
    await this.saveState();
    return { lentExp, returnEntry };
  }

  async updateExpense(id, updates) {
    const idx = this.state.expenses.findIndex((e) => e.id === id);
    if (idx === -1) return null;

    this.state.expenses[idx] = {
      ...this.state.expenses[idx],
      ...updates,
      amount: Math.round(Number(updates.amount ?? this.state.expenses[idx].amount) * 100) / 100,
      timestamp: Number(updates.timestamp ?? this.state.expenses[idx].timestamp)
    };
    this.state.expenses.sort((a, b) => b.timestamp - a.timestamp);
    await this.saveState();
    return this.state.expenses.find((e) => e.id === id);
  }

  async deleteExpense(id) {
    const idx = this.state.expenses.findIndex((e) => e.id === id);
    if (idx === -1) return null;
    const [removed] = this.state.expenses.splice(idx, 1);
    if (!Array.isArray(this.state.deletedIds)) {
      this.state.deletedIds = [];
    }
    if (!this.state.deletedIds.includes(id)) {
      this.state.deletedIds.push(id);
    }
    await this.saveState();
    return removed;
  }

  async restoreExpense(expense) {
    if (!expense || !expense.id) return null;
    if (Array.isArray(this.state.deletedIds)) {
      this.state.deletedIds = this.state.deletedIds.filter((id) => id !== expense.id);
    }
    const exists = this.state.expenses.some((e) => e.id === expense.id);
    if (!exists) {
      this.state.expenses.unshift(expense);
      this.state.expenses.sort((a, b) => b.timestamp - a.timestamp);
    }
    await this.saveState();
    return expense;
  }

  async saveCategory(catData) {
    if (catData.id) {
      const idx = this.state.categories.findIndex((c) => c.id === catData.id);
      if (idx !== -1) {
        this.state.categories[idx] = {
          ...this.state.categories[idx],
          name: String(catData.name || 'Category').trim(),
          emoji: String(catData.emoji || '✨').trim(),
          color: catData.color || '#E06C65'
        };
        await this.saveState();
        return this.state.categories[idx];
      }
    }

    const newCat = {
      id: 'cat_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: String(catData.name || 'New Category').trim(),
      emoji: String(catData.emoji || '✨').trim(),
      color: catData.color || IOS_COLORS[this.state.categories.length % IOS_COLORS.length].hex,
      order: this.state.categories.length
    };
    this.state.categories.push(newCat);
    await this.saveState();
    return newCat;
  }

  async reorderCategories(orderedIds) {
    const map = new Map(this.state.categories.map((c) => [c.id, c]));
    const next = [];
    orderedIds.forEach((id, index) => {
      const item = map.get(id);
      if (item) {
        item.order = index;
        next.push(item);
        map.delete(id);
      }
    });
    map.forEach((item) => {
      item.order = next.length;
      next.push(item);
    });
    this.state.categories = next;
    await this.saveState();
    return this.state.categories;
  }

  async deleteCategory(id) {
    if (this.state.categories.length <= 1) {
      throw new Error('At least one category is required.');
    }
    const idx = this.state.categories.findIndex((c) => c.id === id);
    if (idx === -1) return false;
    this.state.categories.splice(idx, 1);
    this.state.categories.forEach((c, i) => {
      c.order = i;
    });
    const fallbackId = this.state.categories[0].id;
    this.state.expenses.forEach((e) => {
      if (e.categoryId === id) e.categoryId = fallbackId;
    });
    await this.saveState();
    return true;
  }

  async updateSettings(partial) {
    this.state.settings = {
      ...this.state.settings,
      ...partial
    };
    await this.saveState();
    return this.state.settings;
  }

  resolveCategoryIdByName(catName) {
    const clean = String(catName || '').trim().toLowerCase();
    const found = this.state.categories.find(
      (c) => c.name.toLowerCase() === clean
    );
    if (found) return found.id;
    const other = this.state.categories.find((c) => c.id === 'cat_other');
    return other ? other.id : this.state.categories[0].id;
  }

  /**
   * Seeds all 23 exact expenses from tappy-expenses-2026-11-01-to-2026-11-19.csv
   */
  seedExactScreenshotExpenses() {
    this.state.expenses = INITIAL_CSV_EXPENSES.map((row, idx) => {
      const [y, m, d] = row.date.split('-').map(Number);
      const [hh, mm] = row.time.split(':').map(Number);
      // Reduce index seconds slightly for identical minute timestamps so CSV order is preserved
      const ts = new Date(y, m - 1, d, hh, mm, Math.max(0, 59 - idx)).getTime();

      return {
        id: `exp_csv_${idx}_${ts}`,
        amount: Number(row.amount),
        categoryId: this.resolveCategoryIdByName(row.category),
        note: row.note,
        isCredit: false,
        timestamp: ts,
        createdAt: ts
      };
    }).sort((a, b) => b.timestamp - a.timestamp);
  }

  /**
   * Parses and imports a Tappy CSV file (Date,Time,Category,Amount,Currency,Note[,Type])
   */
  async importTappyCSV(csvText) {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return 0;

    // Parse CSV line respecting quoted fields
    const parseCSVLine = (line) => {
      const result = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === ',' && !inQuotes) {
          result.push(cur);
          cur = '';
        } else {
          cur += ch;
        }
      }
      result.push(cur);
      return result;
    };

    const imported = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = parseCSVLine(lines[i]);
      if (cols.length < 4) continue;

      const dateStr = cols[0].trim();
      const timeStr = (cols[1] || '12:00').trim();
      const categoryName = (cols[2] || 'Other').trim();
      const amount = parseFloat(cols[3]);
      const note = cols[5] !== undefined ? cols[5] : '';
      const typeVal = (cols[6] || '').trim().toLowerCase();
      const isCredit = typeVal === 'credit' || typeVal === 'true' || typeVal === '1';

      if (!amount || isNaN(amount)) continue;

      const [y, m, d] = dateStr.split('-').map(Number);
      const [hh, mm] = timeStr.split(':').map(Number);
      const ts = new Date(
        y || new Date().getFullYear(),
        (m || 1) - 1,
        d || 1,
        hh || 12,
        mm || 0,
        Math.max(0, 59 - (i % 60))
      ).getTime();

      imported.push({
        id: `exp_imp_${Date.now()}_${i}`,
        amount: Math.round(amount * 100) / 100,
        categoryId: this.resolveCategoryIdByName(categoryName),
        note: String(note || ''),
        isCredit,
        timestamp: ts,
        createdAt: Date.now()
      });
    }

    if (imported.length > 0) {
      this.state.expenses = [...imported, ...this.state.expenses].sort(
        (a, b) => b.timestamp - a.timestamp
      );
      await this.saveState();
    }
    return imported.length;
  }
}

window.TappyStorage = TappyStorage;
window.IOS_COLORS = IOS_COLORS;
window.CURATED_EMOJIS = CURATED_EMOJIS;
window.DEFAULT_CATEGORIES = DEFAULT_CATEGORIES;
window.INITIAL_CSV_EXPENSES = INITIAL_CSV_EXPENSES;
