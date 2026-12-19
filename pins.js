// Pinned sets: star a set in the summary table; stars are saved in this browser (localStorage).
(function () {
  var PIN_KEY = 'af_pins';

  function readPins() {
    try {
      var a = JSON.parse(localStorage.getItem(PIN_KEY) || '[]');
      return new Set(Array.isArray(a) ? a.map(String) : []);
    } catch (e) {
      return new Set();
    }
  }

  var pins = readPins();
  var pinnedOnly = false;

  function savePins() {
    try { localStorage.setItem(PIN_KEY, JSON.stringify(Array.from(pins))); } catch (e) { /* storage unavailable */ }
  }

  if (typeof passesFilters !== 'function' || typeof updateSummaryTableBody !== 'function') return;

  var basePasses = passesFilters;
  passesFilters = function (l) {
    if (pinnedOnly && !pins.has(String(armorSetsData[l.index].setId))) return false;
    return basePasses(l);
  };

  var baseUpdate = updateSummaryTableBody;
  updateSummaryTableBody = function () {
    baseUpdate.apply(this, arguments);
    addStars();
  };

  function addStars() {
    document.querySelectorAll('#armorSummaryTable tbody tr[data-index]').forEach(function (tr) {
      var set = armorSetsData[Number(tr.dataset.index)];
      var cell = tr.querySelector('.summary-name');
      if (!set || !cell || cell.querySelector('.pin-btn')) return;

      var id = String(set.setId);
      var on = pins.has(id);
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'pin-btn';
      b.textContent = on ? '\u2605' : '\u2606';
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.setAttribute('aria-label', (on ? 'Unpin ' : 'Pin ') + set.name);
      b.title = on ? 'Unpin' : 'Pin to keep this set handy';
      b.style.cssText = 'background:none;border:0;cursor:pointer;font-size:1.15rem;line-height:1;padding:0 8px 0 0;min-width:32px;min-height:32px;color:' + (on ? '#ffd54f' : '#888') + ';';
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        if (pins.has(id)) pins.delete(id); else pins.add(id);
        savePins();
        updateSummaryTableBody();
      });
      cell.insertBefore(b, cell.firstChild);
    });
  }

  var cb = document.getElementById('pinnedOnly');
  if (cb) {
    cb.addEventListener('change', function () {
      pinnedOnly = cb.checked;
      if (typeof filters !== 'undefined') filters.showAll = false;
      updateSummaryTableBody();
    });
  }
})();
