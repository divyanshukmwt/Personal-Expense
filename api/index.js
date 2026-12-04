const fs = require('fs');
const path = require('path');
const os = require('os');

const IS_VERCEL = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const RUNTIME_DATA_FILE = IS_VERCEL
  ? path.join(os.tmpdir(), 'tappy-devices-v2.json')
  : path.join(__dirname, '..', 'data', 'tappy-devices-v2.json');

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

// Per-device isolated state store (keyed by unique deviceId so devices never share data)
let devicesStore = null;

function createEmptyDeviceState() {
  return {
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    expenses: [],
    deletedIds: [],
    settings: {
      currency: '₹',
      currencyCode: 'INR',
      currencyName: 'Indian Rupee',
      language: 'Automatic (English)',
      monthlyBudget: 0,
      cycleStartDay: 1,
      haptics: true
    },
    updatedAt: Date.now()
  };
}

function loadDevicesStore() {
  if (devicesStore) return devicesStore;
  try {
    if (fs.existsSync(RUNTIME_DATA_FILE)) {
      devicesStore = JSON.parse(fs.readFileSync(RUNTIME_DATA_FILE, 'utf8'));
      if (devicesStore && typeof devicesStore === 'object') return devicesStore;
    }
  } catch (_) {}
  devicesStore = {};
  return devicesStore;
}

function getDeviceState(deviceId) {
  if (!deviceId) return createEmptyDeviceState();
  const store = loadDevicesStore();
  if (!store[deviceId]) {
    store[deviceId] = createEmptyDeviceState();
  }
  return store[deviceId];
}

function saveDeviceState(deviceId, state) {
  if (!deviceId) return state;
  const store = loadDevicesStore();
  state.updatedAt = Date.now();
  store[deviceId] = state;
  try {
    const dir = path.dirname(RUNTIME_DATA_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(RUNTIME_DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (_) {}
  return state;
}

function matchCategory(categories, rawInput) {
  const query = String(rawInput || '').trim().toLowerCase();
  if (!query) return categories[0];

  return (
    categories.find((c) => c.id.toLowerCase() === query) ||
    categories.find((c) => c.name.toLowerCase() === query) ||
    categories.find((c) => `${c.emoji} ${c.name}`.toLowerCase() === query) ||
    categories.find((c) => query.includes(c.name.toLowerCase())) ||
    categories.find((c) => c.name.toLowerCase().includes(query)) ||
    categories[0]
  );
}

function sendJSON(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function readRequestBody(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === 'object') {
      return resolve(JSON.stringify(req.body));
    }
    if (typeof req.body === 'string') {
      return resolve(req.body);
    }
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString();
    });
    req.on('end', () => resolve(body));
    req.on('error', () => resolve(''));
  });
}

async function apiHandler(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Device-Id'
    });
    return res.end();
  }

  const rawProto = req.headers['x-forwarded-proto'] || 'http';
  const proto = String(rawProto).split(',')[0].trim() || 'http';
  const host = String(req.headers.host || 'localhost:3000').split(',')[0].trim();
  const rawUrl = req.url || '/';
  const qIdx = rawUrl.indexOf('?');
  const searchParams = new URLSearchParams(qIdx >= 0 ? rawUrl.slice(qIdx + 1) : '');
  const routedSubpath = searchParams.get('__route');
  const pathname = routedSubpath
    ? `/api/${routedSubpath.replace(/^\/+/, '')}`
    : decodeURIComponent(qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl);

  const deviceId = (
    searchParams.get('key') ||
    searchParams.get('deviceId') ||
    req.headers['x-device-id'] ||
    ''
  ).trim();

  // 1. GET /api/state — Strictly isolated per deviceId (never shares across devices)
  if (pathname === '/api/state' && req.method === 'GET') {
    if (!deviceId) {
      return sendJSON(res, 200, createEmptyDeviceState());
    }
    const state = getDeviceState(deviceId);
    return sendJSON(res, 200, state);
  }

  // 2. POST /api/state — Updates only this deviceId's categories & Back-Tap queue
  if (pathname === '/api/state' && req.method === 'POST') {
    const raw = await readRequestBody(req);
    try {
      const incoming = JSON.parse(raw);
      const targetDeviceId = (deviceId || incoming.deviceId || '').trim();
      if (!targetDeviceId) {
        return sendJSON(res, 200, { ok: true });
      }
      const current = getDeviceState(targetDeviceId);
      if (Array.isArray(incoming.categories)) current.categories = incoming.categories;
      if (Array.isArray(incoming.deletedIds)) {
        const mergedDel = new Set([...(current.deletedIds || []), ...incoming.deletedIds]);
        current.deletedIds = Array.from(mergedDel);
      }
      // Remove any server-queued shortcut items that the device has already synced or deleted
      if (Array.isArray(incoming.ackIds) || Array.isArray(incoming.deletedIds)) {
        const removeSet = new Set([
          ...(incoming.ackIds || []),
          ...(current.deletedIds || [])
        ]);
        current.expenses = (current.expenses || []).filter((e) => !removeSet.has(e.id));
      }
      if (incoming.settings) current.settings = { ...current.settings, ...incoming.settings };
      saveDeviceState(targetDeviceId, current);
      return sendJSON(res, 200, { ok: true });
    } catch (e) {
      return sendJSON(res, 400, { ok: false, error: 'Invalid JSON' });
    }
  }

  // 3. GET /api/categories-text OR /api/category-text
  if ((pathname === '/api/categories-text' || pathname === '/api/category-text') && req.method === 'GET') {
    const state = getDeviceState(deviceId);
    const sorted = [...state.categories].sort((a, b) => a.order - b.order);
    const lines = sorted.map((c) => `${c.emoji} ${c.name}`).join('\n');
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    });
    return res.end(lines);
  }

  // 4. GET /api/script
  if (pathname === '/api/script' && req.method === 'GET') {
    const keySuffix = deviceId ? `?key=${encodeURIComponent(deviceId)}` : '';
    const scriptCode = `// Tappy Prewritten All-in-One iOS Popup Script (Isolated Per Device)
const SERVER = "${proto}://${host}";
const KEY_QUERY = "${keySuffix}";

const a1 = new Alert();
a1.title = "How much did you spend?";
const tf1 = a1.addTextField("Amount", "");
tf1.setDecimalPadKeyboard();
a1.addCancelAction("Cancel");
a1.addAction("Done");
if (await a1.presentAlert() === -1) return;
const amount = parseFloat(a1.textFieldValue(0));
if (!amount || amount <= 0) return;

const catReq = new Request(SERVER + "/api/categories-text" + KEY_QUERY);
const catText = await catReq.loadString();
const cats = catText.split("\\n").map(s => s.trim()).filter(Boolean);

const a2 = new Alert();
a2.title = "Choose a category";
cats.forEach(c => a2.addAction(c));
a2.addCancelAction("Cancel");
const catIdx = await a2.presentSheet();
if (catIdx === -1) return;
const chosenCat = cats[catIdx];

const a3 = new Alert();
a3.title = "Add a note (optional)";
a3.addTextField("Note", "");
a3.addCancelAction("Cancel");
a3.addAction("Done");
if (await a3.presentAlert() === -1) return;
const note = a3.textFieldValue(0) || "";

const logReq = new Request(SERVER + "/api/log" + KEY_QUERY);
logReq.method = "POST";
logReq.headers = { "Content-Type": "application/json" };
logReq.body = JSON.stringify({ amount, cat: chosenCat, note });
await logReq.loadJSON();
Script.complete();`;

    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Access-Control-Allow-Origin': '*'
    });
    return res.end(scriptCode);
  }

  // 5. GET or POST /api/log (isolated by deviceId key)
  if (pathname === '/api/log' || pathname.startsWith('/api/log/')) {
    let targetDeviceId = deviceId;
    let amountRaw = searchParams.get('amount') || searchParams.get('add');
    let catRaw = searchParams.get('cat') || searchParams.get('category');
    let noteRaw = searchParams.get('note') || '';

    if (pathname.startsWith('/api/log/')) {
      const parts = pathname.replace('/api/log/', '').split('/');
      if (parts[0]) amountRaw = parts[0];
      if (parts[1]) catRaw = parts[1];
      if (parts.length > 2) noteRaw = parts.slice(2).join('/');
    }

    if (req.method === 'POST') {
      const bodyStr = await readRequestBody(req);
      if (bodyStr) {
        try {
          const json = JSON.parse(bodyStr);
          if (json.key || json.deviceId) targetDeviceId = String(json.key || json.deviceId).trim();
          if (json.amount !== undefined) amountRaw = json.amount;
          if (json.add !== undefined) amountRaw = json.add;
          if (json.cat !== undefined) catRaw = json.cat;
          if (json.category !== undefined) catRaw = json.category;
          if (json.note !== undefined) noteRaw = json.note;
        } catch (_) {
          const formParams = new URLSearchParams(bodyStr);
          if (formParams.has('key')) targetDeviceId = formParams.get('key').trim();
          if (formParams.has('amount')) amountRaw = formParams.get('amount');
          if (formParams.has('cat')) catRaw = formParams.get('cat');
          if (formParams.has('note')) noteRaw = formParams.get('note');
        }
      }
    }

    const numAmount = parseFloat(String(amountRaw || '').replace(/,/g, '').trim());
    if (!numAmount || numAmount <= 0) {
      return sendJSON(res, 400, { ok: false, error: 'Valid amount is required' });
    }

    // Use targetDeviceId or 'default_owner' only for un-keyed personal shortcut
    const bucketKey = targetDeviceId || 'default_owner';
    const state = getDeviceState(bucketKey);
    const matchedCat = matchCategory(state.categories, catRaw);
    const expense = {
      id: `exp_backtap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      amount: Math.round(numAmount * 100) / 100,
      categoryId: matchedCat.id,
      note: String(noteRaw || '').trim(),
      isCredit: false,
      timestamp: Date.now(),
      createdAt: Date.now()
    };

    state.expenses.unshift(expense);
    state.expenses.sort((a, b) => b.timestamp - a.timestamp);
    saveDeviceState(bucketKey, state);

    return sendJSON(res, 200, {
      ok: true,
      deviceId: bucketKey,
      message: `Saved ${state.settings.currency}${expense.amount} in ${matchedCat.emoji} ${matchedCat.name}`,
      expense,
      category: matchedCat
    });
  }

  return sendJSON(res, 404, { ok: false, error: 'API endpoint not found' });
}

module.exports = apiHandler;
