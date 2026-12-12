// --- Global Data ---
let latestData = {};
let volumesData = {};
let volumesLoaded = false;
let volumeFailed = false;
let itemMapping = {};
const nameToId = new Map();
const historyCache = {};
let refreshInterval = null;
let lastRefresh = 0;
let fetchFailed = false;
let fetching = false;
let showF2P = localStorage.getItem('f2pFilter') === 'true';
let flippingMode = localStorage.getItem('flippingMode') || 'piecesToSet';
// "Slow trading" = at least one price in a set last traded more than this long ago.
const STALE_HOURS = 6;
const STALE_MS = STALE_HOURS * 60 * 60 * 1000;
const SLOW_TIP = `At least one price in this set last traded over ${STALE_HOURS} hours ago. That usually just means it trades slowly, so profit may differ from what you would get right now.`;
const REFRESH_MS = 60 * 1000;
const TOP_N = 25;
const API = 'https://prices.runescape.wiki/api/v1/osrs/';
const IMG = 'https://oldschool.runescape.wiki/images/';
const CATEGORIES = [
    ['all', 'All'], ['metal', 'Metal'], ['god', 'God armour'], ['hide', 'Dragonhide'],
    ['barrows', 'Barrows'], ['end', 'Endgame'], ['other', 'Other']
];

function loadSavedFilters() {
    try { return JSON.parse(localStorage.getItem('af_filters') || '{}'); } catch (e) { return {}; }
}
const filters = Object.assign(
    { cat: 'all', q: '', minVol: 0, hideNeg: false, showAll: false },
    loadSavedFilters(),
    { q: '', showAll: false }
);
function saveFilters() {
    const { cat, minVol, hideNeg } = filters;
    localStorage.setItem('af_filters', JSON.stringify({ cat, minVol, hideNeg }));
}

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

function imgUrl(o) {
    if (o.icon) return IMG + encodeURIComponent(o.icon.replace(/ /g, '_'));
    return `${IMG}${o.imgName}.png`;
}

function dayVolume(id) {
    return Number(volumesData.data?.[id] || 0);
}

// Volume text: a number, "No trades" (loaded but nothing recorded), or "unavailable" (never loaded).
function volText(id, prefix) {
    let t;
    if (volumesLoaded) {
        const v = dayVolume(id);
        t = `${prefix}: ${v ? formatNum(v) : 'No trades'}`;
    } else if (volumeFailed) {
        t = `${prefix}: unavailable`;
    } else {
        t = `${prefix}: —`;
    }
    const lim = itemMapping[id]?.limit;
    if (lim) t += ` · Limit: ${formatNum(lim)}/4h`;
    return t;
}

function categoryOf(s) {
    if (s.cat) return s.cat;
    const n = s.name;
    if (/Gold Trimmed|Gilded Armour|^Rune Armour|^Dragon Armour/i.test(n)) return 'metal';
    if (/^(Guthix|Saradomin|Zamorak) Armour/i.test(n)) return 'god';
    if (/Dragonhide|D'hide/i.test(n)) return 'hide';
    if (/^(Ahrim|Dharok|Guthan|Karil|Torag|Verac)/i.test(n)) return 'barrows';
    if (/Moon|Ancestral|Inquisitor|Justiciar|Oathplate|Virtus|Masori|Torva|Sunfire|Hueycoatl|Dagon/i.test(n)) return 'end';
    return 'other';
}

// --- Item mapping + extra sets resolved by name ---
async function loadMapping() {
    try {
        const res = await fetch(API + 'mapping');
        if (!res.ok) throw new Error('mapping ' + res.status);
        const list = await res.json();
        list.forEach(it => {
            itemMapping[it.id] = it;
            if (!nameToId.has(it.name)) nameToId.set(it.name, it.id);
        });
    } catch (e) {
        console.warn('Mapping fetch failed', e);
    }
}

function buildNamedSets() {
    if (typeof namedSetDefs === 'undefined' || !nameToId.size) return;
    const have = new Set(armorSetsData.map(s => String(s.setId)));
    namedSetDefs.forEach(def => {
        const setId = nameToId.get(def.set);
        const ids = def.pieces.map(n => nameToId.get(n));
        if (!setId || ids.some(v => !v)) {
            console.warn('Skipped set (name not found):', def.set);
            return;
        }
        if (have.has(String(setId))) return;
        have.add(String(setId));
        const setItem = itemMapping[setId];
        const items = ids.map((id, i) => ({
            name: def.pieces[i],
            id: String(id),
            icon: itemMapping[id].icon
        }));
        const members = !!setItem.members || items.some(it => itemMapping[it.id].members);
        armorSetsData.push({
            name: def.set,
            items,
            setId: String(setId),
            setImgName: def.set.replace(/ /g, '_'),
            icon: setItem.icon,
            isF2P: !members,
            cat: def.cat
        });
    });
}

// --- Prices ---
function getPriceEntry(itemId) {
    return latestData.data?.[itemId] || null;
}

// Same pricing as before: buy at the lower of the two latest prices, sell at the higher.
// Returns null when the item has no price data at all.
function getBuyPrice(itemId) {
    const d = getPriceEntry(itemId);
    if (!d) return null;
    const low = Number(d.low || 0);
    const high = Number(d.high || 0);
    if (!low && !high) return null;
    return Math.min(low || Infinity, high || Infinity);
}

function getSellPrice(itemId) {
    const d = getPriceEntry(itemId);
    if (!d) return null;
    const low = Number(d.low || 0);
    const high = Number(d.high || 0);
    if (!low && !high) return null;
    return Math.max(low, high);
}

function priceAgeMs(itemId) {
    const d = getPriceEntry(itemId);
    if (!d) return Infinity;
    const times = [d.highTime, d.lowTime].filter(Boolean);
    if (!times.length) return Infinity;
    return Date.now() - Math.min(...times) * 1000;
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
    if (fetchFailed) {
        timeEl.textContent = 'update failed';
    } else {
        let t = lastRefresh ? formatTimeAgo(lastRefresh) : '';
        if (lastRefresh && volumeFailed) t += ' · volume unavailable';
        timeEl.textContent = t;
    }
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

            img.src = imgUrl(item);
            img.alt = item.name;
            makeLink(pieceCard, `https://prices.runescape.wiki/osrs/item/${item.id}`);

            pieceEl.querySelector('.piece-name').textContent = item.name;
            pieceEl.querySelector('.piece-volume').textContent = 'Loading volume...';
            pieceEl.querySelector('.piece-price-buy').textContent = 'Loading...';
            piecesList.appendChild(pieceEl);
        });

        const mainCard = wrapper.querySelector('.set-main-card .set-main-info');
        const mainImg = mainCard.querySelector('img');
        mainImg.src = imgUrl({ icon: set.icon, imgName: set.setImgName });
        mainImg.alt = set.name;
        makeLink(mainCard, `https://prices.runescape.wiki/osrs/item/${set.setId}`);
        mainCard.querySelector('.piece-name').textContent = set.name;
        mainCard.querySelector('.piece-volume').id = `armor-setVolume-${idx}`;
        mainCard.querySelector('.piece-price-buy').id = `armor-setSell-${idx}`;

        const bottomSummary = wrapper.querySelector('.set-bottom-summary');
        const historyBox = wrapper.querySelector('.history-box');
        wrapper.querySelector('.set-profit').id = `armor-setProfitRange-${idx}`;
        wrapper.querySelector('.set-roi').id = `armor-setROI-${idx}`;
        const totalBuyEl = wrapper.querySelector('.set-total-buy');
        totalBuyEl.textContent = flippingMode === 'piecesToSet'
            ? 'Loading total buy cost...'
            : 'Loading total sell price...';

        const setCardEl = wrapper.querySelector('.set-main-card');
        [piecesList, totalBuyEl, setCardEl, bottomSummary, historyBox].forEach(el => {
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
        wrapper.appendChild(historyBox);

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

            card.querySelector('.piece-price-buy').textContent =
                price !== null ? `${label}: ${formatNum(price)} gp` : `${label}: —`;

            const taxEl = card.querySelector('.piece-tax');
            if (taxEl) taxEl.textContent = (!p2s && price !== null) ? `Tax: ${formatNum(geTax(price))} gp` : '';

            const volEl = card.querySelector('.piece-volume');
            if (volEl) volEl.textContent = volText(item.id, 'Daily vol');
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
                const slow = calc.stale
                    ? ` <span style="color:#a0a0a0;font-size:0.8em;" title="${SLOW_TIP}">(slow trading)</span>`
                    : '';
                profitEl.innerHTML = `Profit (after tax): <span class="${cls}">${formatNum(calc.profit)} gp</span>${slow}`;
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
        const setVolEl = document.getElementById(`armor-setVolume-${idx}`);
        if (setVolEl) setVolEl.textContent = volText(set.setId, 'Set daily vol');
    });
}

// --- Price history chart (detail view) ---
async function drawHistory(idx) {
    const set = armorSetsData[idx];
    const wrap = document.getElementById(`armor-set-${idx}`);
    const cv = wrap?.querySelector('.history-canvas');
    const note = wrap?.querySelector('.history-note');
    if (!cv || !note) return;
    try {
        let rows = historyCache[set.setId];
        if (!rows) {
            const res = await fetch(`${API}timeseries?timestep=1h&id=${set.setId}`);
            if (!res.ok) throw new Error('timeseries ' + res.status);
            rows = (await res.json()).data || [];
            historyCache[set.setId] = rows;
        }
        const last = rows.slice(-24);
        const hi = last.map(r => r.avgHighPrice);
        const lo = last.map(r => r.avgLowPrice);
        const all = [...hi, ...lo].filter(v => v);
        if (all.length < 2) {
            note.textContent = 'No recent price history.';
            return;
        }
        const g = cv.getContext('2d');
        const W = cv.width, H = cv.height, pad = 16;
        const min = Math.min(...all), max = Math.max(...all);
        g.clearRect(0, 0, W, H);
        const line = (vals, color) => {
            g.strokeStyle = color;
            g.lineWidth = 3;
            g.beginPath();
            let started = false;
            vals.forEach((v, i) => {
                if (!v) return;
                const x = pad + i * (W - 2 * pad) / Math.max(vals.length - 1, 1);
                const y = H - pad - (v - min) / ((max - min) || 1) * (H - 2 * pad);
                if (started) g.lineTo(x, y); else { g.moveTo(x, y); started = true; }
            });
            g.stroke();
        };
        line(lo, '#888');
        line(hi, '#00e676');
        note.textContent = `Green: hourly average high price. Grey: hourly average low price. Range ${formatNum(min)} to ${formatNum(max)} gp.`;
    } catch (e) {
        note.textContent = 'Price history unavailable.';
    }
}

// --- Summary Table ---
function getSortValue(col, row) {
    if (col === 'name') return row.name.toLowerCase();
    if (col === 'vol') return row.vol;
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
        case 'vol': return 'Daily vol';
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
    const sortSel = document.getElementById('sortSel');
    if (sortSel) sortSel.value = summarySort.column;
}

function setSort(col) {
    if (summarySort.column === col) {
        summarySort.direction = summarySort.direction === 'asc' ? 'desc' : 'asc';
    } else {
        summarySort.column = col;
        summarySort.direction = col === 'name' ? 'asc' : 'desc';
    }
    updateSummaryTableBody();
    updateSortArrows();
}

function passesFilters(l) {
    const set = armorSetsData[l.index];
    if (showF2P && !set.isF2P) return false;
    if (filters.cat !== 'all' && set.cat !== filters.cat) return false;
    if (filters.q && !set.name.toLowerCase().includes(filters.q)) return false;
    if (filters.minVol && volumesLoaded && l.vol < filters.minVol) return false;
    if (filters.hideNeg && (l.incomplete || l.profit < 0)) return false;
    return true;
}

function updateSummaryTableBody() {
    const tbody = document.querySelector('#armorSummaryTable tbody');
    if (!tbody) return;

    const all = sortSummary(
        armorSetsData.map((s, i) => ({
            ...calculateArmorProfit(s),
            name: s.name,
            index: i,
            vol: dayVolume(s.setId)
        }))
    );
    const filtered = all.filter(passesFilters);
    const shown = filters.showAll ? filtered : filtered.slice(0, TOP_N);

    tbody.innerHTML = '';
    const rowTemplate = document.getElementById('summaryRowTemplate');

    if (!shown.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 5;
        td.textContent = 'No sets match these filters.';
        td.style.textAlign = 'center';
        tr.appendChild(td);
        tbody.appendChild(tr);
    }

    shown.forEach(l => {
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
            tag.textContent = ' slow trading';
            tag.title = SLOW_TIP;
            tag.style.cssText = 'color:#a0a0a0;font-size:0.75em;font-weight:400;';
            nameCell.appendChild(tag);
        }

        const profitEl = tr.querySelector('.summary-profit');
        const roiEl = tr.querySelector('.summary-roi');
        const costEl = tr.querySelector('.summary-cost');
        const volEl = tr.querySelector('.summary-vol');
        profitEl.dataset.label = 'Profit';
        roiEl.dataset.label = 'ROI';
        costEl.dataset.label = headerLabel('cost');
        volEl.dataset.label = 'Daily vol';

        if (l.incomplete) {
            profitEl.textContent = '—';
            profitEl.className = 'summary-profit';
            roiEl.textContent = '—';
            costEl.textContent = '—';
        } else {
            profitEl.textContent = `${formatNum(l.profit)} gp`;
            profitEl.className = `summary-profit ${l.profit >= 0 ? 'profit-positive' : 'profit-negative'}`;
            roiEl.textContent = `${l.roi.toFixed(2)}%`;
            costEl.textContent = `${formatNum(l.totalCost)} gp`;
        }
        if (volumesLoaded) volEl.textContent = l.vol ? formatNum(l.vol) : '0';
        else volEl.textContent = volumeFailed ? 'N/A' : '—';

        tr.addEventListener('click', e => {
            if (e.target.closest('a')) return;
            window.location.hash = '#' + set.setImgName;
        });

        tbody.appendChild(tr);
    });

    const slowCount = shown.filter(l => l.stale).length;
    const meta = document.getElementById('tableMeta');
    const staleNote = document.getElementById('staleNote');
    const moreBtn = document.getElementById('showMoreBtn');
    if (meta) meta.textContent = `Showing ${shown.length} of ${filtered.length} sets`;
    if (staleNote) {
        const notes = [];
        if (slowCount) notes.push(`"Slow trading" means at least one price in that set last traded over ${STALE_HOURS} hours ago. It usually just trades slowly, so profit may differ from what you would get right now.`);
        if (volumeFailed && !volumesLoaded) notes.push('Daily volume could not be loaded.');
        else if (volumesLoaded) notes.push('A volume of 0 means no trades were recorded for that set.');
        staleNote.textContent = notes.join(' ');
    }
    if (moreBtn) {
        moreBtn.style.display = filtered.length > TOP_N ? 'block' : 'none';
        moreBtn.textContent = filters.showAll ? `Show top ${TOP_N} only` : `Show all ${filtered.length} sets`;
    }
}

function initSummaryTable() {
    const armorSummary = document.getElementById('armorSummary');
    if (!armorSummary) return;
    const btnStyle = 'background:none;border:0;color:inherit;font:inherit;cursor:pointer;padding:0;';
    const th = col => `<th data-col='${col}' scope='col'><button type='button' style='${btnStyle}'></button></th>`;
    armorSummary.innerHTML = `
        <table class='summary-table' id='armorSummaryTable'>
            <thead><tr>${['name', 'profit', 'roi', 'cost', 'vol'].map(th).join('')}</tr></thead>
            <tbody></tbody>
        </table>
        <p id='tableMeta' class='table-meta'></p>
        <p id='staleNote' class='table-meta'></p>
        <button type='button' id='showMoreBtn' class='chip show-more'></button>`;

    document.querySelectorAll('#armorSummaryTable thead th').forEach(h => {
        h.addEventListener('click', () => setSort(h.getAttribute('data-col')));
    });
    document.getElementById('showMoreBtn').addEventListener('click', () => {
        filters.showAll = !filters.showAll;
        updateSummaryTableBody();
    });
    updateSummaryTableBody();
    updateSortArrows();
}

// --- Filters UI ---
function syncFilterUI() {
    document.querySelectorAll('#catChips .chip').forEach(b => {
        b.setAttribute('aria-pressed', b.dataset.cat === filters.cat ? 'true' : 'false');
    });
    document.getElementById('volSel').value = String(filters.minVol);
    document.getElementById('hideNeg').checked = filters.hideNeg;
}

function initFilters() {
    const chips = document.getElementById('catChips');
    chips.innerHTML = '';
    CATEGORIES.forEach(([key, label]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip';
        b.textContent = label;
        b.dataset.cat = key;
        b.addEventListener('click', () => {
            filters.cat = key;
            filters.showAll = false;
            saveFilters();
            syncFilterUI();
            updateSummaryTableBody();
        });
        chips.appendChild(b);
    });

    const apply = () => { filters.showAll = false; saveFilters(); updateSummaryTableBody(); };
    document.getElementById('searchBox').addEventListener('input', e => {
        filters.q = e.target.value.trim().toLowerCase();
        filters.showAll = false;
        updateSummaryTableBody();
    });
    document.getElementById('volSel').addEventListener('change', e => { filters.minVol = Number(e.target.value); apply(); });
    document.getElementById('hideNeg').addEventListener('change', e => { filters.hideNeg = e.target.checked; apply(); });
    document.getElementById('sortSel').addEventListener('change', e => {
        summarySort.column = e.target.value;
        summarySort.direction = e.target.value === 'name' ? 'asc' : 'desc';
        updateSummaryTableBody();
        updateSortArrows();
    });
    syncFilterUI();
}

function initF2PToggle() {
    const f2pFilter = document.getElementById('f2pFilter');
    if (!f2pFilter) return;
    f2pFilter.checked = showF2P;
    f2pFilter.addEventListener('change', function () {
        showF2P = this.checked;
        filters.showAll = false;
        localStorage.setItem('f2pFilter', showF2P ? 'true' : 'false');
        updateSummaryTableBody();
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
    drawHistory(idx);
}

// --- Flip Mode ---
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

// --- Fetch Prices & Volumes ---
async function fetchLatestPrices() {
    if (fetching) return;
    fetching = true;
    try {
        const [latestRes, volRes] = await Promise.all([
            fetch(API + 'latest'),
            fetch(API + 'volumes').catch(() => null)
        ]);
        if (!latestRes.ok) throw new Error('latest ' + latestRes.status);
        latestData = await latestRes.json();

        try {
            if (!volRes || !volRes.ok) throw new Error('volumes failed');
            volumesData = await volRes.json();
            volumesLoaded = true;
            volumeFailed = false;
        } catch (e) {
            console.warn('Volume fetch failed', e);
            volumeFailed = true;
        }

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
    const filterBar = document.getElementById('filterBar');
    if (backBtn) backBtn.style.display = showDetail ? 'inline-flex' : 'none';
    if (f2pToggle) f2pToggle.style.display = showDetail ? 'none' : 'flex';
    if (filterBar) filterBar.style.display = showDetail ? 'none' : 'block';
}

// --- What's New (button hides itself after whatsNewDays days) ---
function whatsNewActive() {
    const items = window.whatsNewItems || [];
    if (!items.length) return false;
    const start = window.whatsNewDate ? new Date(window.whatsNewDate + 'T00:00:00') : null;
    if (!start || isNaN(start.getTime())) return true;
    const days = window.whatsNewDays || 7;
    return Date.now() < start.getTime() + days * 24 * 60 * 60 * 1000;
}

function initWhatsNew() {
    const btn = document.getElementById('whatsNewBtn');
    const popup = document.getElementById('whatsNewPopup');
    const closeBtn = document.getElementById('whatsNewClose');
    const list = document.getElementById('whatsNewList');
    if (!btn || !popup || !closeBtn || !list) return;

    if (!whatsNewActive()) {
        btn.style.display = 'none';
        return;
    }

    list.innerHTML = '';
    (window.whatsNewItems || []).forEach(item => {
        const li = document.createElement('li');
        li.textContent = item;
        list.appendChild(li);
    });

    btn.addEventListener('click', () => popup.classList.add('visible'));
    closeBtn.addEventListener('click', () => popup.classList.remove('visible'));
    popup.addEventListener('click', e => { if (e.target === popup) popup.classList.remove('visible'); });
}

// --- Init ---
window.addEventListener('load', async () => {
    startRefreshTicker();
    updateRefreshIndicator();
    initWhatsNew();

    await loadMapping();
    buildNamedSets();
    armorSetsData.forEach(s => { s.cat = categoryOf(s); });

    createArmorSections();
    initSummaryTable();
    initFilters();
    initF2PToggle();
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
