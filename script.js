/* script.js - Portfolio Tracker v3.1 (full) */
/* Features:
   - Load from portfolios_data.json (preferred) or localStorage
   - Save minimal portfolios_data.json (symbol, qty, price)
   - Fetch Yahoo /v8/finance/chart/ meta (regularMarketPrice, previousClose)
   - In-memory caching (60s)
   - Turbo mode (parallel per-portfolio refresh) OFF by default
   - Row loading indicator, prominent update flash, realtime status label with counter
   - Context menu: Refresh this stock, Delete stock (with Undo)
   - Sorting by header (asc/desc/reset)
*/

const STORAGE_KEY = 'portfolios_grid_compact_v3_1';
const DATA_FILE = 'portfolios_data.json';
const QUERY1 = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const ALLORIGINS = 'https://api.allorigins.win/raw?url=';

let portfolios = null;
let turboMode = true; // OFF by default
let autoTimer = null;
let autoRunning = false;
let deletedStack = [];
let inMemoryCache = {}; // { symbol: {ts: number, meta: object} }
const CACHE_TTL = 60 * 1000; // 60 seconds

// --- Utility & Data Loading ---

async function fetchJsonNoThrow(url) {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    return await r.json();
  } catch (e) {
    return null;
  }
}

async function loadDataFile() {
  // Try to fetch the data file from same folder. This works when served via a web server.
  try {
    const r = await fetch(DATA_FILE + '?_=' + Date.now());
    if (r.ok) {
      const j = await r.json();
      // normalize to minimal
      const minimal = {};
      Object.keys(j).forEach(k => {
        minimal[k] = (j[k] || []).map(s => ({ symbol: s.symbol, qty: s.qty, price: s.price }));
      });
      return minimal;
    }
  } catch (e) {
    // could be file:// or CORS blocked
  }
  return null;
}

async function loadPortfolios() {
  // 1. load file if available
  const fileData = await loadDataFile();
  if (fileData && Object.keys(fileData).length) {
    portfolios = fileData;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(portfolios));
    return;
  }
  // 2. fallback to localStorage
  const ls = localStorage.getItem(STORAGE_KEY);
  if (ls) {
    portfolios = JSON.parse(ls);
    return;
  }
  // 3. fallback to built-in minimal demo if nothing present
  portfolios = {
    "VP6474": [
      {"symbol":"CDSL","qty":21,"price":1270},
      {"symbol":"CUPID","qty":51,"price":129},
      {"symbol":"SUZLON","qty":90,"price":61},
      {"symbol":"GKWLIMITED","qty":3,"price":3719.21},
      {"symbol":"SIGACHI","qty":373,"price":64.7},
      {"symbol":"SWANCORP","qty":37,"price":768.5},
      {"symbol":"IREDA","qty":101,"price":253.95},
      {"symbol":"CONFIPET","qty":263,"price":57},
      {"symbol":"RBA","qty":36,"price":162.5},
      {"symbol":"PROTEAN","qty":12,"price":1035},
      {"symbol":"LXCHEM","qty":40,"price":589},
      {"symbol":"AZAD","qty":69,"price":1153.49},
      {"symbol":"ETERNAL","qty":211,"price":178.01},
      {"symbol":"TRIDENT","qty":321,"price":33.05},
      {"symbol":"HBLENGINE.BO","qty":70,"price":412.57},
      {"symbol":"ITC","qty":49,"price":435},
      {"symbol":"JIOFIN","qty":411,"price":238.6},
      {"symbol":"MENONBE","qty":100,"price":151.7},
      {"symbol":"PREMIERENE","qty":50,"price":637},
      {"symbol":"RVNL","qty":21,"price":495},
      {"symbol":"GOLDBEES","qty":30,"price":85.11},
      {"symbol":"SILVERBEES","qty":21,"price":109},
      {"symbol":"ELECTCAST","qty":51,"price":100.25},
      {"symbol":"MUNJALAU","qty":151,"price":95.26}
    ],
    "VM5769": [
      {"symbol":"INDOSTAR","qty":26,"price":572},
      {"symbol":"HSCL","qty":283,"price":148.26},
      {"symbol":"FORCEMOT","qty":18,"price":3282.09},
      {"symbol":"BANDHANBNK","qty":38,"price":687.05}
    ],
    "BHATIA": [
      {"symbol":"JUBLINGREA","qty":6,"price":731},
      {"symbol":"RBA","qty":26,"price":162.3},
      {"symbol":"ETERNAL","qty":302,"price":139.53}
    ]
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(portfolios));
}

function savePortfoliosToLocal() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(portfolios));
}

// Save minimal JSON and trigger download (browsers can't overwrite local files silently)
function saveToFile() {
  const minimal = {};
  Object.keys(portfolios).forEach(k => {
    minimal[k] = (portfolios[k] || []).map(s => ({ symbol: s.symbol, qty: s.qty, price: s.price }));
  });
  const blob = new Blob([JSON.stringify(minimal, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = DATA_FILE;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('Saved minimal portfolios_data.json. Place this file next to the HTML on a server to load it automatically.', 4000);
}

// --- Yahoo fetch / caching ---

function fetchSymbol(sym) {
  // keep suffix if user provided (.BO, .NS etc.)
  return sym.includes('.') ? sym : (sym + '.NS');
}

async function fetchMeta(sym) {
  // in-memory cache
  const key = sym;
  const now = Date.now();
  if (inMemoryCache[key] && (now - inMemoryCache[key].ts) < CACHE_TTL) {
    return inMemoryCache[key].meta;
  }

  const fs = fetchSymbol(sym);
  const direct = QUERY1 + encodeURIComponent(fs);

  // Try direct (may be blocked by CORS if file served via file://, but fine on a server)
  try {
    const r = await fetch(direct);
    if (r.ok) {
      const j = await r.json();
      const meta = j?.chart?.result?.[0]?.meta ?? null;
      inMemoryCache[key] = { ts: Date.now(), meta };
      return meta;
    }
  } catch (e) {
    // continue to proxy fallback
  }

  // Fallback: AllOrigins with cache-buster to avoid stale proxy caching
  try {
    const r2 = await fetch(ALLORIGINS + encodeURIComponent(direct + '?_=' + Date.now()));
    if (r2.ok) {
      const txt = await r2.text();
      const j2 = JSON.parse(txt);
      const meta = j2?.chart?.result?.[0]?.meta ?? null;
      inMemoryCache[key] = { ts: Date.now(), meta };
      return meta;
    }
  } catch (e) {
    // fallthrough
  }
  return null;
}

// --- DOM helpers & UI building ---

const sections = document.getElementById('sections');
const realtimeStatus = document.getElementById('realtimeStatus');
const lastRefreshEl = document.getElementById('lastRefresh');
const ctxMenu = document.getElementById('ctxMenu');
const toastEl = document.getElementById('toast');

function buildUI() {
  sections.innerHTML = '';
  Object.keys(portfolios).forEach(name => {
    const sec = document.createElement('div');
    sec.className = 'portfolio-section';

    sec.innerHTML = `
      <div class="portfolio-top" data-name="${name}">
        <div style="display:flex;align-items:center">
          <div class="portfolio-title"><span class="caret collapsed">▾</span>${name}</div>
          <div class="small ctx-hint" style="margin-left:8px">Right-click row for menu</div>
        </div>
        <div class="summary-cards">
          <div class="sum-card"><div class="label">Today's P/L</div><div class="val" id="todaypl-${name}">0</div></div>
          <div class="sum-card"><div class="label">Invested</div><div class="val" id="inv-${name}">0</div></div>
          <div class="sum-card"><div class="label">Current</div><div class="val" id="cur-${name}">0</div></div>
          <div class="sum-card"><div class="label">P/L</div><div class="val" id="pl-${name}">0</div></div>
        </div>
      </div>
      <div class="table-wrap" id="wrap-${name}">
        <table class="grid" id="grid-${name}">
          <thead>
            <tr class="grid-header" data-portfolio="${name}">
              <th class="symbol" data-col="symbol">Symbol</th>
              <th data-col="qty">Qty</th>
              <th data-col="price">Buy Price</th>
              <th data-col="ltp">LTP</th>
              <th data-col="prevClose">Prev Close</th>
              <th data-col="todayChangePct">Today's Δ%</th>
              <th data-col="todayPL">Today's P/L</th>
              <th data-col="invested">Invested</th>
              <th data-col="current">Current</th>
              <th data-col="pl">P/L</th>
              <th data-col="pct">%</th>
            </tr>
          </thead>
          <tbody></tbody>
        </table>
      </div>
    `;
    sections.appendChild(sec);
  });

  populateGrids();
  attachPortfolioToggles();
  attachHeaderClickEffects();
  attachContextMenuHandlers();
  attachHeaderSorting();
}

function populateGrids() {
  Object.keys(portfolios).forEach(name => {
    const tbody = document.querySelector(`#grid-${name} tbody`);
    tbody.innerHTML = '';
    portfolios[name].forEach((s, idx) => {
      const invested = s.qty * s.price;
      const current = (s.currValue ?? (s.currPrice || 0)) * s.qty;
      const pl = current - invested;
      const pct = invested ? (pl / invested * 100) : 0;
      const todayPL = s.todayPL ?? 0;
      const prevClose = (typeof s.prevClose !== 'undefined') ? s.prevClose : null;
      const todayChangePct = (typeof s.todayChangePct !== 'undefined') ? s.todayChangePct : null;

      const tr = document.createElement('tr');
      tr.dataset.portfolio = name;
      tr.dataset.idx = idx;

      tr.innerHTML = `
        <td class="symbol">${s.symbol}</td>
        <td class="smalltext">${s.qty}</td>
        <td class="smalltext">${Number(s.price).toFixed(2)}</td>
        <td id="ltp-${name}-${idx}" class="num">${(s.currPrice !== undefined && s.currPrice !== null) ? Number(s.currPrice).toFixed(2) : '-'}</td>
        <td id="pc-${name}-${idx}" class="num">${(prevClose !== null && prevClose !== undefined) ? Number(prevClose).toFixed(2) : '-'}</td>
        <td id="tchg-${name}-${idx}" class="num ${todayChangePct>=0?'cell-positive':''}">${(todayChangePct !== null && todayChangePct !== undefined) ? Number(todayChangePct).toFixed(2) : '-'}</td>
        <td id="todaypl-${name}-${idx}" class="num ${(todayPL>=0)?'cell-positive':'cell-negative'}">${(typeof todayPL!=='undefined')? Number(todayPL).toFixed(2) : '-'}</td>
        <td id="inv-${name}-${idx}" class="num">${invested.toFixed(2)}</td>
        <td id="cur-${name}-${idx}" class="num">${current.toFixed(2)}</td>
        <td id="pl-${name}-${idx}" class="num ${(pl>=0)?'cell-positive':'cell-negative'}">${pl.toFixed(2)}</td>
        <td id="pct-${name}-${idx}" class="num ${(pl>=0)?'cell-positive':'cell-negative'}">${pct.toFixed(2)}</td>
      `;

      // Right-click context menu
      tr.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        showContextMenu(ev.clientX, ev.clientY, name, idx, s.symbol);
      });

      tbody.appendChild(tr);
    });
    updateSummary(name);
  });
}

// --- Context menu & delete/refresh with undo ---

let ctxTarget = null;
function attachContextMenuHandlers() {
  document.addEventListener('click', () => hideContextMenu());
  window.addEventListener('resize', () => hideContextMenu());
  const elmDelete = document.getElementById('ctxDelete');
  const elmRefresh = document.getElementById('ctxRefresh');
  if (elmDelete) elmDelete.addEventListener('click', () => {
    if (!ctxTarget) return hideContextMenu();
    const { portfolio, idx } = ctxTarget;
    deleteWithUndo(portfolio, idx);
    hideContextMenu();
  });
  if (elmRefresh) elmRefresh.addEventListener('click', () => {
    if (!ctxTarget) return hideContextMenu();
    const { portfolio, idx } = ctxTarget;
    refreshRow(portfolio, idx);
    hideContextMenu();
  });
}

function showContextMenu(x, y, portfolio, idx, symbol) {
  ctxTarget = { portfolio, idx, symbol };
  ctxMenu.style.left = x + 'px';
  ctxMenu.style.top = y + 'px';
  ctxMenu.style.display = 'block';
}
function hideContextMenu() {
  ctxMenu.style.display = 'none';
  ctxTarget = null;
}

function deleteWithUndo(portfolio, idx) {
  const item = portfolios[portfolio][idx];
  portfolios[portfolio].splice(idx, 1);
  savePortfoliosToLocal();
  deletedStack.push({ portfolio, idx, item });
  populateGrids();
  showUndoToast(item.symbol, () => {
    const last = deletedStack.pop();
    if (!last) return;
    portfolios[last.portfolio].splice(last.idx, 0, last.item);
    savePortfoliosToLocal();
    populateGrids();
  });
}

let toastTimer = null;
function showUndoToast(symbol, undoFn) {
  clearTimeout(toastTimer);
  toastEl.innerHTML = `${symbol} deleted — <a id="undoLink">Undo</a>`;
  toastEl.style.display = 'flex';
  const link = document.getElementById('undoLink');
  if (link) link.onclick = (e) => { e.preventDefault(); undoFn(); toastEl.style.display = 'none'; };
  toastTimer = setTimeout(() => { toastEl.style.display = 'none'; deletedStack.pop(); }, 10000);
}

function showToast(msg, timeout = 3000) {
  toastEl.textContent = msg;
  toastEl.style.display = 'flex';
  setTimeout(() => { toastEl.style.display = 'none'; }, timeout);
}

// --- Sorting by header ---

let currentSort = {}; // { portfolioName: { col, dir } }

function attachHeaderSorting() {
  document.querySelectorAll('.grid thead th').forEach(th => {
    const col = th.dataset.col;
    if (!col) return;
    th.style.cursor = 'pointer';
    th.addEventListener('click', () => {
      const table = th.closest('table');
      const name = table.id.replace('grid-', '');
      sortGrid(name, col);
      // update visual indicator classes
      document.querySelectorAll(`#grid-${name} thead th`).forEach(t => t.classList.remove('sorted-asc', 'sorted-desc'));
      const dir = currentSort[name] && currentSort[name].dir;
      if (dir === 1) th.classList.add('sorted-asc'); else if (dir === -1) th.classList.add('sorted-desc');
    });
  });
}

function sortGrid(portfolio, col) {
  currentSort[portfolio] = currentSort[portfolio] || { col: null, dir: 0 };
  if (currentSort[portfolio].col !== col) currentSort[portfolio] = { col, dir: 1 };
  else if (currentSort[portfolio].dir === 1) currentSort[portfolio].dir = -1;
  else currentSort[portfolio].dir = 0; // reset
  if (currentSort[portfolio].dir === 0) {
    // reload original order from save (file/localStorage)
    loadPortfolios().then(() => {
      populateGrids();
    });
    return;
  }
  const dir = currentSort[portfolio].dir;
  portfolios[portfolio].sort((a, b) => {
    let va = a[col];
    let vb = b[col];
    if (col === 'symbol') { va = a.symbol; vb = b.symbol; }
    if (va === undefined || va === null) va = (col === 'symbol' ? a.symbol : 0);
    if (vb === undefined || vb === null) vb = (col === 'symbol' ? b.symbol : 0);
    if (typeof va === 'string') return dir * va.localeCompare(vb);
    return dir * (va - vb);
  });
  populateGrids();
}

// --- Row refresh, update DOM & summary ---

async function refreshRow(portfolio, idx) {
  const s = portfolios[portfolio][idx];
  const row = document.querySelector(`tr[data-portfolio="${portfolio}"][data-idx="${idx}"]`);
  if (row) row.classList.add('loading-row');
  const prevLtp = (typeof s.currPrice !== 'undefined') ? s.currPrice : null;

  try {
    const meta = await fetchMeta(s.symbol);
    if (meta) {
      const ltp = (typeof meta.regularMarketPrice !== 'undefined') ? meta.regularMarketPrice : (s.currPrice ?? null);
      const prevClose = (typeof meta.previousClose !== 'undefined') ? meta.previousClose : (meta.chartPreviousClose ?? null);
      const finalLtp = (ltp === null || ltp === undefined) ? (s.currPrice ?? null) : ltp;

      const invested = s.qty * s.price;
      const current = (finalLtp !== null) ? s.qty * finalLtp : (s.currValue ?? s.qty * (s.currPrice ?? 0));
      const pl = current - invested;
      const pct = invested ? (pl / invested * 100) : 0;
      const todayPL = (prevClose !== null && prevClose !== undefined) ? (finalLtp - prevClose) * s.qty : ((s.currPrice ? (finalLtp - s.currPrice) * s.qty : 0));
      const todayChangePct = (prevClose !== null && prevClose !== undefined && prevClose !== 0) ? ((finalLtp - prevClose) / prevClose * 100) : null;

      // store updated values
      s.currPrice = finalLtp;
      s.prevClose = prevClose;
      s.currValue = current;
      s.pnl = pl;
      s.pnlPct = pct;
      s.todayPL = todayPL;
      s.todayChangePct = todayChangePct;

      savePortfoliosToLocal();
      updateRowDOM(portfolio, idx, prevLtp);
    } else {
      // API failed - preserve last-known values
      updateRowDOM(portfolio, idx, prevLtp, true);
    }
  } catch (e) {
    updateRowDOM(portfolio, idx, prevLtp, true);
  } finally {
    if (row) row.classList.remove('loading-row');
  }
}

function updateRowDOM(portfolio, idx, prevLtp, apiFailed = false) {
  const s = portfolios[portfolio][idx];
  const ltpEl = document.getElementById(`ltp-${portfolio}-${idx}`);
  const pcEl = document.getElementById(`pc-${portfolio}-${idx}`);
  const tchgEl = document.getElementById(`tchg-${portfolio}-${idx}`);
  const invEl = document.getElementById(`inv-${portfolio}-${idx}`);
  const curEl = document.getElementById(`cur-${portfolio}-${idx}`);
  const plEl = document.getElementById(`pl-${portfolio}-${idx}`);
  const pctEl = document.getElementById(`pct-${portfolio}-${idx}`);
  const todayEl = document.getElementById(`todaypl-${portfolio}-${idx}`);

  if (ltpEl) ltpEl.textContent = (typeof s.currPrice !== 'undefined' && s.currPrice !== null) ? Number(s.currPrice).toFixed(2) : '-';
  if (pcEl) pcEl.textContent = (typeof s.prevClose !== 'undefined' && s.prevClose !== null) ? Number(s.prevClose).toFixed(2) : '-';
  if (tchgEl) tchgEl.textContent = (typeof s.todayChangePct !== 'undefined' && s.todayChangePct !== null) ? Number(s.todayChangePct).toFixed(2) : '-';
  if (invEl) invEl.textContent = (s.qty * s.price).toFixed(2);
  if (curEl) curEl.textContent = (s.currValue !== undefined ? Number(s.currValue).toFixed(2) : '-');
  if (plEl) plEl.textContent = (s.pnl !== undefined ? Number(s.pnl).toFixed(2) : '-');
  if (pctEl) pctEl.textContent = (s.pnlPct !== undefined ? Number(s.pnlPct).toFixed(2) : '-');
  if (todayEl) todayEl.textContent = (s.todayPL !== undefined ? Number(s.todayPL).toFixed(2) : '-');

  // color classes
  [plEl, pctEl, todayEl, tchgEl].forEach(el => {
    if (!el) return;
    const v = Number(el.textContent.replace(/,/g, ''));
    el.classList.remove('cell-positive', 'cell-negative');
    if (isFinite(v)) {
      if (v >= 0) el.classList.add('cell-positive');
      else el.classList.add('cell-negative');
    }
  });

  // flash animation if price changed and not from fallback
  const row = document.querySelector(`tr[data-portfolio="${portfolio}"][data-idx="${idx}"]`);
  if (row && prevLtp !== null && !apiFailed && s.currPrice !== prevLtp) {
    row.classList.remove('row-flash-up', 'row-flash-down');
    void row.offsetWidth; // force reflow
    if (s.currPrice > prevLtp) row.classList.add('row-flash-up');
    else row.classList.add('row-flash-down');
    setTimeout(() => { row.classList.remove('row-flash-up', 'row-flash-down'); }, 1400);
  }

  // update portfolio summary immediately
  updateSummary(portfolio);
}

// --- refreshAll (turbo/sequential) with realtime counter ---

async function refreshAll(showLog = false) {
  const names = Object.keys(portfolios);
  let total = 0;
  names.forEach(n => total += portfolios[n].length);
  let completed = 0;
  realtimeStatus.textContent = 'Updating: -';

  if (turboMode) {
    // parallel per portfolio
    for (const p of names) {
      const promises = portfolios[p].map((_, i) => (async () => {
        // Show immediate status for this entry (note: ordering in parallel is race-y)
        realtimeStatus.textContent = `Updating: ${portfolios[p][i].symbol} (${completed + 1} of ${total})`;
        await refreshRow(p, i);
        completed++;
      })());
      // wait for this portfolio's batch to settle before moving to next portfolio
      await Promise.allSettled(promises);
    }
  } else {
    // sequential across portfolios & rows
    for (const p of names) {
      for (let i = 0; i < portfolios[p].length; i++) {
        realtimeStatus.textContent = `Updating: ${portfolios[p][i].symbol} (${completed + 1} of ${total})`;
        await refreshRow(p, i);
        completed++;
      }
    }
  }

  realtimeStatus.textContent = 'Idle';
  if (lastRefreshEl) lastRefreshEl.textContent = (new Date()).toLocaleTimeString();
}

// --- Summary calculation ---

function updateSummary(name) {
  const arr = portfolios[name] || [];
  const invested = arr.reduce((a, s) => a + (s.qty * s.price), 0);
  const current = arr.reduce((a, s) => a + ((s.qty * (s.currPrice || 0)) || 0), 0);
  const pl = current - invested;
  const pct = invested ? (pl / invested * 100) : 0;
  const todayPL = arr.reduce((a, s) => a + (s.todayPL || 0), 0);

  const invEl = document.getElementById(`inv-${name}`);
  const curEl = document.getElementById(`cur-${name}`);
  const plEl = document.getElementById(`pl-${name}`);
  const todayEl = document.getElementById(`todaypl-${name}`);

  if (invEl) invEl.textContent = invested.toFixed(2);
  if (curEl) curEl.textContent = current.toFixed(2);
  if (plEl) { plEl.textContent = pl.toFixed(2) + ' (' + pct.toFixed(2) + '%)'; plEl.style.color = pl >= 0 ? 'var(--green)' : 'var(--red)'; }
  if (todayEl) todayEl.textContent = todayPL.toFixed(2);
}

// --- UI small helpers ---

function attachPortfolioToggles() {
  document.querySelectorAll('.portfolio-top').forEach(el => {
    const name = el.dataset.name;
    const wrap = document.getElementById('wrap-' + name);
    const caret = el.querySelector('.caret');
    caret.classList.remove('collapsed');
    el.addEventListener('click', (ev) => {
      if (ev.target.tagName === 'INPUT' || ev.target.tagName === 'BUTTON' || ev.target.closest('#modal')) return;
      const isCollapsed = wrap.style.display === 'none';
      if (isCollapsed) { wrap.style.display = 'block'; caret.classList.remove('collapsed'); }
      else { wrap.style.display = 'none'; caret.classList.add('collapsed'); }
    });
  });
}

function attachHeaderClickEffects() {
  document.querySelectorAll('.grid thead tr').forEach(header => {
    header.addEventListener('click', () => {
      header.classList.add('header-press');
      setTimeout(() => header.classList.remove('header-press'), 350);
    });
  });
}

// --- Modal add stock & file load handling ---

const modal = document.getElementById('modal');

function setupModalHandlers() {
  const addBtn = document.getElementById('addBtn');
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      const sel = document.getElementById('modalPortfolio');
      sel.innerHTML = '';
      Object.keys(portfolios).forEach(k => {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = k;
        sel.appendChild(o);
      });
      document.getElementById('modalSymbol').value = '';
      document.getElementById('modalQty').value = 1;
      document.getElementById('modalPrice').value = 0;
      modal.style.display = 'flex';
    });
  }

  const modalCancel = document.getElementById('modalCancel');
  const modalAdd = document.getElementById('modalAdd');
  if (modalCancel) modalCancel.addEventListener('click', () => modal.style.display = 'none');
  if (modalAdd) modalAdd.addEventListener('click', () => {
    const port = document.getElementById('modalPortfolio').value;
    const sym = document.getElementById('modalSymbol').value.trim();
    const qty = Number(document.getElementById('modalQty').value) || 0;
    const price = Number(document.getElementById('modalPrice').value) || 0;
    if (!sym || qty <= 0 || price <= 0) { alert('Enter valid details'); return; }
    portfolios[port].push({ symbol: sym, qty: qty, price: price });
    savePortfoliosToLocal();
    modal.style.display = 'none';
    buildUI();
  });
}

// File load control (hidden input)
const fileLoadInput = document.getElementById('fileLoadInput');
if (fileLoadInput) {
  fileLoadInput.addEventListener('change', async (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    try {
      const txt = await f.text();
      const j = JSON.parse(txt);
      const minimal = {};
      Object.keys(j).forEach(k => minimal[k] = (j[k] || []).map(s => ({ symbol: s.symbol, qty: s.qty, price: s.price })));
      portfolios = minimal;
      savePortfoliosToLocal();
      buildUI();
      showToast('Loaded file data into app', 3000);
    } catch (e) {
      alert('Invalid JSON file');
    }
  });
}

// Buttons: auto, refresh, save, turbo
function setupButtons() {
  const autoBtn = document.getElementById('autoBtn');
  const refreshBtn = document.getElementById('refreshBtn');
  const saveBtn = document.getElementById('saveBtn');
  const turboBtn = document.getElementById('turboBtn');

  if (refreshBtn) refreshBtn.addEventListener('click', () => refreshAll(true));
  if (saveBtn) saveBtn.addEventListener('click', saveToFile);
  if (turboBtn) turboBtn.addEventListener('click', () => {
    turboMode = !turboMode;
    turboBtn.textContent = `⚡ Turbo: ${turboMode ? 'ON' : 'OFF'}`;
  });
  if (autoBtn) autoBtn.addEventListener('click', () => {
    autoRunning = !autoRunning;
    document.getElementById('autoState').textContent = autoRunning ? 'ON' : 'OFF';
    autoBtn.textContent = autoRunning ? '⏸ Stop Auto' : '▶️ Start Auto';
    if (autoRunning) autoTimer = setInterval(() => refreshAll(), 15000);
    else { clearInterval(autoTimer); autoTimer = null; }
  });
}

// --- Initialization ---

async function init() {
  await loadPortfolios();
  buildUI();
  setupModalHandlers();
  setupButtons();
  // initial refresh (sequential to be safe)
  await refreshAll();
}

// Run
init();
