// --- Global Data ---
let latestData = {};
let volumesData = {};
let refreshInterval = null;
let lastRefresh = 0;
let fetchFailed = false;
let fetching = false;
let showF2P = localStorage.getItem('f2pFilter') === 'true';
let flippingMode = localStorage.getItem('flippingMode') || 'piecesToSet';
let priceMode = localStorage.getItem('priceMode') || 'instant';
const STALE_MS = 60 * 60 * 1000;
const REFRESH_MS = 60 * 1000;
const API = 'https://prices.runescape.wiki/api/v1/osrs/';

// --- Sorting State ---
let summarySort = { column: 'profit', direction: 'desc' };

// --- Utils ---
function formatNum(num) {
    if (num === null || num === undefined || num === '') return '—';
    const n = Number(num);
    return Number.isFinite(n) ? n.toLocaleString() : '—';
}

function geTax(price) {
    return Math.floor(Math.min(price * 0.02, 5_000_000));
}

function getPriceEntry(itemId) {
    return latestData.data?.[itemId] || null;
}

// Instant: buy at the instant-buy price (high), sell at the instant-sell price (low).
// Patient: buy at the lower price, sell at the higher price.
function getBuyPrice(itemId) {
    const d = getPriceEntry(itemId);
    if (!d || !d.high || !d.low) return null;
    return priceMode === 'instant' ? d.high : d.low;
}

function getSellPrice(itemId) {
    const d = getPriceEntry(itemId);
    if (!d || !d.high || !d.low) return null;
    return priceMode === 'instant' ? d.low : d.high;
}

function priceAgeMs(itemId) {
    const d = getPriceEntry(itemId);
    if (!d) return Infinity;
    const t = Math.min(d.highTime || 0, d.lowTime || 0);
    return t ? Date.now() - t * 1000 : Infinity;
}

function isStale(set) {
    return [set.setId, ...set.items.map(i => i.id)].some(id => priceAgeMs(id) > STALE_MS);
}

function calculatePieceSales(set) {
    let gross = 0;
    let tax = 0;
    for (const item of set.items) {
        const price = getSellPrice(item.id);
        if (price === null) return null;
        gross += price;
        tax += geTax(price);
    }
    return { gross, tax };
}

function getVisibleSetIndex() {
    return armorSetsData.findIndex((_, i) => {
        const el = document.getElementById(`armor-set-${i}`);
        return el && el.style.display !== 'none';
    });
}

// --- Profit Calculation (single source of truth) ---
function calculateArmorProfit(set) {
    let cost = null;
    let revenue = null;

    if (flippingMode === 'piecesToSet') {
        const buys = set.items.map(i => getBuyPrice(i.id));
        const sell = getSellPrice(set.setId);
        if (sell !== null && buys.every(v => v !== null)) {
            cost = buys.reduce((a, b) => a + b, 0);
            revenue = sell - geTax(sell);
        }
    } else {
        const buy = getBuyPrice(set.setId);
        const sales = calculatePieceSales(set);
        if (buy !== null && sales) {
            cost = buy;
            revenue = sales.gross - sales.tax;
        }
    }

    if (cost === null) {
        return { profit: null, totalCost: null, roi: null, incomplete: true, stale: false };
    }
    const profit = Math.floor(revenue - cost);
    const roi = cost ? (profit / cost) * 100 : 0;
    return { profit, totalCost: cost, roi, incomplete: false, stale: isStale(set) };
}

// --- Refresh Indicator ---
function getFreshnessColor() {
    if (!lastRefresh) return '#888';
    const diff = (Date.now() - lastRefresh) / 1000;
    if (diff < 120) return 'green';
    if (diff < 600) return 'yellow';
    return 'red';
}

function formatTimeAgo(ms) {
    const diff = Math.floor((Date.now() - ms) / 1000);
    if (diff < 60) return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    return `${Math.floor(diff / 3600)}h ago`;
}

function updateRefreshIndicator() {
    const dot = document.querySelector('.refresh-dot');
    const timeEl = document.getElementById('refreshTime');
    if (!dot || !timeEl) return;
    dot.style.backgroundColor = fetchFailed ? 'red' : getFreshnessColor();
    if (fetchFailed) timeEl.textContent = 'update failed';
    else timeEl.textContent = lastRefresh ? formatTimeAgo(lastRefresh) : '';
}

async function refreshData() {
    await fetchLatestPrices();
}

function startRefreshTicker() {
    if (refreshInterval) clearInterval(refreshInterval);
    refreshInterval = setInterval(updateRefreshIndicator, 15000);
}

// --- Clickable cards (keyboard accessible) ---
function makeLink(el, url) {
    el.style.cursor = 'pointer';
    el.tabIndex = 0;
    el.setAttribute('role', 'link');
    const open = () => window.open(url, '_blank', 'noopener,noreferrer');
    el.addEventListener('click', open);
    el.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open();
        }
    });
}

// --- Create Armor Sections ---
function createArmorSections() {
    const container = document.getElementById('armorSection');
    if (!container) return;
    container.innerHTML = '';

    const pieceTemplate = document.getElementById('pieceTemplate');
    const setTemplate = document.getElementById('setTemplate');

    armorSetsData.forEach((set, idx) => {
        const setEl = setTemplate.content.cloneNode(true);
        const wrapper = setEl.querySelector('.set-wrapper');
        wrapper.id = `armor-set-${idx}`;
        wrapper.dataset.f2p = set.isF2P ? 'true' : 'false';
        wrapper.style.display = 'none';

        const piecesList = wrapper.querySelector('.pieces-list');
        set.items.forEach(item => {
            const pieceEl = pieceTemplate.content.cloneNode(true);
            const pieceCard = pieceEl.querySelector('.piece-card');
            const img = pieceEl.querySelector('img.piece-icon');

            img.src = `https://oldschool.runescape.wiki/images/${item.imgName}.png`;
            img.alt = item.name;
            makeLink(pieceCard, `https://prices.runescape.wiki/osrs/item/${item.id}`);

            pieceEl.querySelector('.piece-name').textContent = item.name;
            pieceEl.querySelector('.piece-volume').textContent = 'Loading volume...';
            pieceEl.querySelector('.piece-price-buy').textContent = 'Loading...';
            piecesList.appendChild(pieceEl);
        });

        const mainCard = wrapper.querySelector('.set-main-card .set-main-info');
        const mainImg = mainCard.querySelector('img');
        mainImg.src = `https://oldschool.runescape.wiki/images/${set.setImgName}.png`;
        mainImg.alt = set.name;
        makeLink(mainCard, `https://prices.runescape.wiki/osrs/item/${set.setId}`);
        mainCard.querySelector('.piece-name').textContent = set.name;
        mainCard.querySelector('.piece-volume').id = `armor-setVolume-${idx}`;
        mainCard.querySelector('.piece-price-buy').id = `armor-setSell-${idx}`;

        const bottomSummary = wrapper.querySelector('.set-bottom-summary');
        wrapper.querySelector('.set-profit').id = `armor-setProfitRange-${idx}`;
        wrapper.querySelector('.set-roi').id = `armor-setROI-${idx}`;
        const totalBuyEl = wrapper.querySelector('.set-total-buy');
        totalBuyEl.textContent = flippingMode === 'piecesToSet'
            ? 'Loading total buy cost...'
            : 'Loading total sell price...';

        const setCardEl = wrapper.querySelector('.set-main-card');
        [piecesList, totalBuyEl, setCardEl, bottomSummary].forEach(el => {
            if (el && el.parentNode === wrapper) wrapper.removeChild(el);
        });

        if (flippingMode === 'piecesToSet') {
            wrapper.appendChild(piecesList);
            wrapper.appendChild(totalBuyEl);
            wrapper.appendChild(setCardEl);
        } else {
            wrapper.appendChild(setCardEl);
            wrapper.appendChild(piecesList);
            wrapper.appendChild(totalBuyEl);
        }
        wrapper.appendChild(bottomSummary);

        container.appendChild(wrapper);
    });
}

// --- Update Armor Prices ---
function updateArmorPrices() {
    const p2s = flippingMode === 'piecesToSet';

    armorSetsData.forEach((set, idx) => {
        const container = document.getElementById(`armor-set-${idx}`);
        if (!container) return;

        const calc = calculateArmorProfit(set);

        container.querySelectorAll('.pieces-list .piece-card').forEach((card, i) => {
            const item = set.items[i];
            const price = p2s ? getBuyPrice(item.id) : getSellPrice(item.id);
            const label = p2s ? 'Buy Price' : 'Sell Price';
            const vol = Number(volumesData.data?.[item.id] || 0);

            card.querySelector('.piece-price-buy').textContent =
                price !== null ? `${label}: ${formatNum(price)} gp` : `${label}: —`;

            const taxEl = card.querySelector('.piece-tax');
            if (taxEl) taxEl.textContent = (!p2s && price !== null) ? `Tax: ${formatNum(geTax(price))} gp` : '';

            const volEl = card.querySelector('.piece-volume');
            if (volEl) volEl.textContent = vol ? `Daily vol: ${formatNum(vol)}` : 'Daily vol: —';
        });

        const totalBuyEl = container.querySelector('.set-total-buy');
        const sellEl = container.querySelector(`#armor-setSell-${idx}`);
        const setTaxEl = container.querySelector('.set-main-card .piece-tax');

        if (p2s) {
            const setSell = getSellPrice(set.setId);
            if (totalBuyEl) totalBuyEl.textContent = `Total buy cost: ${formatNum(calc.totalCost)} gp`;
            if (sellEl) sellEl.textContent = `Sell price: ${formatNum(setSell)} gp`;
            if (setTaxEl) setTaxEl.textContent = setSell !== null ? `Tax: ${formatNum(geTax(setSell))} gp` : '';
        } else {
            const sales = calculatePieceSales(set);
            if (totalBuyEl) totalBuyEl.textContent = `Total sell price: ${formatNum(sales ? sales.gross : null)} gp`;
            if (sellEl) sellEl.textContent = `Buy price: ${formatNum(getBuyPrice(set.setId))} gp`;
            if (setTaxEl) setTaxEl.textContent = '';
        }

        const profitEl = container.querySelector(`#armor-setProfitRange-${idx}`);
        if (profitEl) {
            if (calc.incomplete) {
                profitEl.textContent = 'Profit (after tax): —';
            } else {
                const cls = calc.profit >= 0 ? 'profit-positive' : 'profit-negative';
                const stale = calc.stale ? ' <span style="color:#ffd54f;font-size:0.8em;">(stale prices)</span>' : '';
                profitEl.innerHTML = `Profit (after tax): <span class="${cls}">${formatNum(calc.profit)} gp</span>${stale}`;
            }
        }

        const roiEl = container.querySelector(`#armor-setROI-${idx}`);
        if (roiEl) {
            roiEl.textContent = calc.incomplete
                ? 'ROI (after tax): —'
                : `ROI (after tax): ${calc.roi.toFixed(2)}%`;
        }
    });
}

// --- Update Set Volumes (piece volumes are set in updateArmorPrices) ---
function updateVolumes() {
    armorSetsData.forEach((set, idx) => {
        const setVol = Number(volumesData.data?.[set.setId] || 0);
        const setVolEl = document.getElementById(`armor-setVolume-${idx}`);
        if (setVolEl) setVolEl.textContent = setVol ? `Set daily vol: ${formatNum(setVol)}` : 'Set daily vol: —';
    });
}

// --- F2P Filter (summary only) ---
function applyF2PFilter(onlyF2P) {
    document.querySelectorAll('#armorSummaryTable tbody tr').forEach(row => {
        const isF2P = row.getAttribute('data-f2p') === 'true';
        row.style.display = (onlyF2P && !isF2P) ? 'none' : '';
    });
}

// --- Summary Table ---
function getSortValue(col, row) {
    if (col === 'name') return row.name.toLowerCase();
    if (row.incomplete) return null;
    if (col === 'roi') return Number(row.roi);
    if (col === 'cost') return Number(row.totalCost);
    return Number(row.profit);
}

function sortSummary(list) {
    const { column, direction } = summarySort;
    return list.sort((a, b) => {
        const va = getSortValue(column, a);
        const vb = getSortValue(column, b);
        if (va === null && vb === null) return 0;
        if (va === null) return 1;
        if (vb === null) return -1;
        if (va < vb) return direction === 'asc' ? -1 : 1;
        if (va > vb) return direction === 'asc' ? 1 : -1;
        return 0;
    });
}

function headerLabel(col) {
    switch (col) {
        case 'name': return 'Armor Set';
        case 'profit': return 'Profit per set';
        case 'roi': return 'ROI %';
        default: return flippingMode === 'piecesToSet' ? 'Total Pieces Cost' : 'Total Set Cost';
    }
}

function updateSortArrows() {
    document.querySelectorAll('#armorSummaryTable thead th').forEach(th => {
        const col = th.getAttribute('data-col');
        const active = col === summarySort.column;
        const arrow = active ? (summarySort.direction === 'asc' ? ' ▲' : ' ▼') : '';
        const btn = th.querySelector('button');
        if (btn) btn.textContent = headerLabel(col) + arrow;
        th.setAttribute('aria-sort', active ? (summarySort.direction === 'asc' ? 'ascending' : 'descending') : 'none');
    });
}

function updateSummaryTableBody() {
    const tbody = document.querySelector('#armorSummaryTable tbody');
    if (!tbody) return;

    const list = sortSummary(
        armorSetsData.map((s, i) => ({ ...calculateArmorProfit(s), name: s.name, index: i }))
    );

    tbody.innerHTML = '';
    const rowTemplate = document.getElementById('summaryRowTemplate');

    list.forEach(l => {
        const set = armorSetsData[l.index];
        const tr = rowTemplate.content.cloneNode(true).querySelector('tr');
        tr.dataset.index = l.index;
        tr.dataset.f2p = set.isF2P ? 'true' : 'false';

        const nameCell = tr.querySelector('.summary-name');
        const link = document.createElement('a');
        link.href = '#' + set.setImgName;
        link.textContent = l.name;
        link.style.color = 'inherit';
        link.style.textDecoration = 'none';
        nameCell.appendChild(link);
        if (l.stale) {
            const tag = document.createElement('span');
            tag.textContent = ' stale';
            tag.title = 'Some prices are over 1 hour old';
            tag.style.cssText = 'color:#ffd54f;font-size:0.75em;';
            nameCell.appendChild(tag);
        }

        const profitEl = tr.querySelector('.summary-profit');
        if (l.incomplete) {
            profitEl.textContent = '—';
            profitEl.className = 'summary-profit';
            tr.querySelector('.summary-roi').textContent = '—';
            tr.querySelector('.summary-cost').textContent = '—';
        } else {
            profitEl.textContent = `${formatNum(l.profit)} gp`;
            profitEl.className = `summary-profit ${l.profit >= 0 ? 'profit-positive' : 'profit-negative'}`;
            tr.querySelector('.summary-roi').textContent = `${l.roi.toFixed(2)}%`;
            tr.querySelector('.summary-cost').textContent = `${formatNum(l.totalCost)} gp`;
        }

        tr.addEventListener('click', e => {
            if (e.target.closest('a')) return;
            window.location.hash = '#' + set.setImgName;
        });

        tbody.appendChild(tr);
    });

    applyF2PFilter(showF2P);
}

function initSummaryTable() {
    const armorSummary = document.getElementById('armorSummary');
    if (!armorSummary) return;
    const btnStyle = 'background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:0;';
    armorSummary.innerHTML = `
        <table class="summary-table" id="armorSummaryTable">
            <thead>
                <tr>
                    <th data-col="name" scope="col"><button type="button" style="${btnStyle}"></button></th>
                    <th data-col="profit" scope="col"><button type="button" style="${btnStyle}"></button></th>
                    <th data-col="roi" scope="col"><button type="button" style="${btnStyle}"></button></th>
                    <th data-col="cost" scope="col"><button type="button" style="${btnStyle}"></button></th>
                </tr>
            </thead>
            <tbody></tbody>
        </table>`;

    document.querySelectorAll('#armorSummaryTable thead th').forEach(th => {
        th.addEventListener('click', () => {
            const col = th.getAttribute('data-col');
            if (summarySort.column === col) {
                summarySort.direction = summarySort.direction === 'asc' ? 'desc' : 'asc';
            } else {
                summarySort.column = col;
                summarySort.direction = col === 'name' ? 'asc' : 'desc';
            }
            updateSummaryTableBody();
            updateSortArrows();
        });
    });
    updateSummaryTableBody();
    updateSortArrows();
}

function initF2PToggle() {
    const f2pFilter = document.getElementById('f2pFilter');
    if (!f2pFilter) return;
    f2pFilter.checked = showF2P;
    f2pFilter.addEventListener('change', function () {
        showF2P = this.checked;
        localStorage.setItem('f2pFilter', showF2P ? 'true' : 'false');
        applyF2PFilter(showF2P);
    });
}

// --- Show only single set by index ---
function showSingleSet(idx) {
    document.querySelector('.main-content').style.display = 'none';
    document.getElementById('armorSummary').style.display = 'none';
    const armorSection = document.getElementById('armorSection');
    armorSection.style.display = 'block';
    armorSetsData.forEach((s, i) => {
        const el = document.getElementById(`armor-set-${i}`);
        if (el) el.style.display = i == idx ? 'block' : 'none';
    });
    updateLeftControls(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// --- Flip Mode / Price Mode ---
function updateModeUI() {
    updateSortArrows();
    updateSummaryTableBody();
    updateArmorPrices();
}

function initModeTabs() {
    const tabs = document.querySelectorAll('.mode-tab[data-mode]');

    function setActiveTab(mode) {
        const armorSection = document.getElementById('armorSection');
        const isDetailView = armorSection.style.display !== 'none';
        const visibleIdx = getVisibleSetIndex();

        flippingMode = mode;
        localStorage.setItem('flippingMode', flippingMode);

        tabs.forEach(tab => {
            const on = tab.dataset.mode === mode;
            tab.classList.toggle('active', on);
            tab.setAttribute('aria-pressed', on ? 'true' : 'false');
        });

        createArmorSections();
        updateModeUI();
        updateVolumes();

        if (isDetailView && visibleIdx >= 0) showSingleSet(visibleIdx);
    }

    tabs.forEach(tab => tab.addEventListener('click', () => setActiveTab(tab.dataset.mode)));
    setActiveTab(flippingMode);
}

function initPriceTabs() {
    const tabs = document.querySelectorAll('.price-tab');
    function setPrice(mode) {
        priceMode = mode;
        localStorage.setItem('priceMode', mode);
        tabs.forEach(t => {
            const on = t.dataset.price === mode;
            t.classList.toggle('active', on);
            t.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        updateSummaryTableBody();
        updateArmorPrices();
    }
    tabs.forEach(t => t.addEventListener('click', () => setPrice(t.dataset.price)));
    setPrice(priceMode);
}

// --- Fetch Prices & Volumes ---
async function fetchLatestPrices() {
    if (fetching) return;
    fetching = true;
    try {
        const [latestRes, volRes] = await Promise.all([
            fetch(API + 'latest'),
            fetch(API + 'volumes')
        ]);
        if (!latestRes.ok) throw new Error('latest ' + latestRes.status);
        latestData = await latestRes.json();
        if (volRes.ok) volumesData = await volRes.json();
        lastRefresh = Date.now();
        fetchFailed = false;
        updateArmorPrices();
        updateVolumes();
        updateSummaryTableBody();
    } catch (e) {
        console.warn('Failed to fetch prices', e);
        fetchFailed = true;
    } finally {
        fetching = false;
        updateRefreshIndicator();
    }
}

// --- Hash handling ---
function handleHashChange() {
    let hash = window.location.hash.substring(1);
    try { hash = decodeURIComponent(hash); } catch (e) { /* keep raw hash */ }

    if (!hash) {
        document.querySelector('.main-content').style.display = 'block';
        document.getElementById('armorSummary').style.display = 'block';
        document.getElementById('armorSection').style.display = 'none';
        updateLeftControls(false);
        return;
    }
    const idx = armorSetsData.findIndex(s => s.setImgName === hash);
    if (idx >= 0) showSingleSet(idx);
}

window.addEventListener('hashchange', handleHashChange);

document.getElementById('backBtn')?.addEventListener('click', () => {
    history.pushState(null, '', window.location.pathname + window.location.search);
    handleHashChange();
});

function updateLeftControls(showDetail) {
    const backBtn = document.getElementById('backBtn');
    const f2pToggle = document.getElementById('f2pToggle');
    if (backBtn) backBtn.style.display = showDetail ? 'inline-flex' : 'none';
    if (f2pToggle) f2pToggle.style.display = showDetail ? 'none' : 'flex';
}

// --- Init ---
window.addEventListener('load', async () => {
    startRefreshTicker();
    updateRefreshIndicator();

    createArmorSections();
    initSummaryTable();
    initF2PToggle();
    initPriceTabs();
    initModeTabs();

    document.getElementById('armorSection').style.display = 'none';
    updateLeftControls(false);

    if (window.location.hash) handleHashChange();
    await fetchLatestPrices();

    setInterval(() => { if (!document.hidden) fetchLatestPrices(); }, REFRESH_MS);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Date.now() - lastRefresh > REFRESH_MS) fetchLatestPrices();
    });
});

function initWhatsNew() {
    const btn = document.getElementById('whatsNewBtn');
    const popup = document.getElementById('whatsNewPopup');
    const closeBtn = document.getElementById('whatsNewClose');
    const list = document.getElementById('whatsNewList');
    if (!btn || !popup || !closeBtn || !list) return;

    function populateList() {
        list.innerHTML = '';
        const items = window.whatsNewItems || [];
        if (items.length) {
            items.forEach(item => {
                const li = document.createElement('li');
                li.textContent = item;
                list.appendChild(li);
            });
        } else {
            const li = document.createElement('li');
            li.textContent = 'No new updates at this time.';
            list.appendChild(li);
        }
    }

    let retryCount = 0;
    const retryInterval = setInterval(() => {
        if (window.whatsNewItems || retryCount >= 10) {
            populateList();
            clearInterval(retryInterval);
        }
        retryCount++;
    }, 100);

    btn.addEventListener('click', () => popup.classList.add('visible'));
    closeBtn.addEventListener('click', () => popup.classList.remove('visible'));
    popup.addEventListener('click', e => { if (e.target === popup) popup.classList.remove('visible'); });
}

window.addEventListener('load', initWhatsNew);
