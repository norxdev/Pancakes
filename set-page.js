(function () {
  var API = 'https://prices.runescape.wiki/api/v1/osrs/latest';
  var box = document.getElementById('live');
  if (!box) return;
  var setId = box.dataset.setId, items = JSON.parse(box.dataset.items).map(String);
  var fmt = function (n) { return Number(n).toLocaleString(); };
  var tax = function (p) { return Math.floor(Math.min(p * 0.02, 5000000)); };
  var cls = function (v) { return v >= 0 ? 'pos' : 'neg'; };

  fetch(API).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (res) {
    var d = res.data || {};
    var buy = function (id) { var e = d[id]; if (!e) return null; var v = [e.low, e.high].filter(Boolean); return v.length ? Math.min.apply(null, v) : null; };
    var sell = function (id) { var e = d[id]; if (!e) return null; var v = [e.low, e.high].filter(Boolean); return v.length ? Math.max.apply(null, v) : null; };

    document.querySelectorAll('[data-buy]').forEach(function (td) { var p = buy(td.dataset.buy); td.textContent = p === null ? 'n/a' : fmt(p) + ' gp'; });
    document.querySelectorAll('[data-sell]').forEach(function (td) { var p = sell(td.dataset.sell); td.textContent = p === null ? 'n/a' : fmt(p) + ' gp'; });

    var pieceBuys = items.map(buy), pieceSells = items.map(sell), setSell = sell(setId), setBuy = buy(setId);
    var a = document.getElementById('p2s'), b = document.getElementById('s2p');

    if (setSell !== null && pieceBuys.every(function (v) { return v !== null; })) {
      var cost = pieceBuys.reduce(function (x, y) { return x + y; }, 0);
      var profit = Math.floor(setSell - tax(setSell) - cost);
      a.innerHTML = '<strong>Buy pieces, sell set:</strong> cost ' + fmt(cost) + ' gp, profit after tax <span class="' + cls(profit) + '">' + fmt(profit) + ' gp</span> (' + (profit / cost * 100).toFixed(2) + '% ROI)';
    } else { a.textContent = 'Buy pieces, sell set: price data unavailable.'; }

    if (setBuy !== null && pieceSells.every(function (v) { return v !== null; })) {
      var net = pieceSells.reduce(function (x, y) { return x + y - tax(y); }, 0);
      var pr = Math.floor(net - setBuy);
      b.innerHTML = '<strong>Buy set, sell pieces:</strong> cost ' + fmt(setBuy) + ' gp, profit after tax <span class="' + cls(pr) + '">' + fmt(pr) + ' gp</span> (' + (pr / setBuy * 100).toFixed(2) + '% ROI)';
    } else { b.textContent = 'Buy set, sell pieces: price data unavailable.'; }

    document.getElementById('age').textContent = 'Prices loaded ' + new Date().toLocaleTimeString() + '. Based on the latest recorded trades.';
  }).catch(function () {
    document.getElementById('p2s').textContent = 'Live prices are unavailable right now. Try again shortly or use the main tool.';
    document.getElementById('s2p').textContent = '';
  });
})();
