// Run from the repo root:  node build-pages.js
// Reads itemid.js (armorSetsData) and writes sets/*.html, sets/index.html and sitemap.xml
const fs = require('fs');
const vm = require('vm');
const SITE = 'https://www.armourflipper.com';
const today = new Date().toISOString().slice(0, 10);

const src = fs.readFileSync('itemid.js', 'utf8') + '\n;this.armorSetsData = armorSetsData;';
const ctx = {}; vm.createContext(ctx); vm.runInContext(src, ctx);
const sets = ctx.armorSetsData;

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const slug = n => n.toLowerCase().replace(/'/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const head = (title, desc, path) => `<!DOCTYPE html>
<html lang="en">
<head>
  <script>window.AF_IS_PROD = (location.hostname === 'armourflipper.com' || location.hostname === 'www.armourflipper.com');</script>
  <script>
    (function () {
      var off = document.cookie.split('; ').some(function (r) { return r === 'adsense_disabled=true'; });
      if (window.AF_IS_PROD && !off) {
        var s = document.createElement('script');
        s.async = true; s.crossOrigin = 'anonymous';
        s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2729054958892731';
        document.head.appendChild(s);
      }
    })();
  </script>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="canonical" href="${SITE}${path}">
  <meta name="robots" content="index, follow">
  <link rel="stylesheet" href="/style.css?v=2">
  <link rel="icon" href="/favicon.ico">
  <style>.wrap{max-width:900px;margin:0 auto;padding:16px}.wrap h1,.wrap h2{color:#e0e0e0}.wrap p,.wrap li{color:#c8c8c8;line-height:1.55}.wrap a{color:#00e676}.stat{background:#1e1e1e;border:1px solid #333;border-radius:8px;padding:12px;margin:10px 0}.pos{color:#00e676}.neg{color:#ff5252}table.p{width:100%;border-collapse:collapse}table.p td,table.p th{padding:8px;border-bottom:1px solid #333;text-align:left}</style>
</head>
<body>
  <header class="sticky-header"><div class="header-left"><a class="site-title" href="/" style="color:inherit;text-decoration:none;">Armour Flipper</a></div></header>
  <main class="wrap">
`;
const foot = `  </main>
  <footer style="text-align:center;padding:10px;font-size:.9rem;color:#888;margin-top:20px;">
    &copy; <span id="y"></span> Armour Flipper. Not affiliated with Jagex. <a href="/privacy.html" style="color:#888">Privacy Policy</a> &middot; <a href="/sets/" style="color:#888">All sets</a>
  </footer>
  <script>document.getElementById('y').textContent = new Date().getFullYear();</script>
`;

fs.mkdirSync('sets', { recursive: true });
const urls = [{ loc: '/', mod: today }, { loc: '/sets/', mod: today }, { loc: '/privacy.html', mod: today }];

sets.forEach(set => {
  const s = slug(set.name), path = `/sets/${s}.html`;
  const f2p = set.isF2P ? 'Free-to-play' : 'Members';
  const n = set.items.length;
  const title = `${set.name} Flip Profit (OSRS) | Armour Flipper`;
  const desc = `Live OSRS Grand Exchange prices and profit after the 2% tax for flipping the ${set.name}: buy the ${n} pieces and sell the set, or buy the set and sell the pieces.`;
  const ld = {
    '@context': 'https://schema.org', '@type': 'WebPage', name: title, description: desc, url: SITE + path,
    isPartOf: { '@type': 'WebSite', name: 'Armour Flipper', url: SITE + '/' }
  };
  const rows = set.items.map(i => `<tr><td>${esc(i.name)}</td><td data-buy="${i.id}">-</td><td data-sell="${i.id}">-</td></tr>`).join('');
  const html = head(title, desc, path) + `    <p><a href="/">&larr; Armour Flipper</a> / <a href="/sets/">All sets</a></p>
    <h1>${esc(set.name)}: Flipping Profit</h1>
    <p>The ${esc(set.name)} is a ${f2p.toLowerCase()} armour set made of ${n} pieces. Players flip it on the Grand Exchange by comparing what the pieces cost with what the combined set sells for. Prices below come live from the OSRS Wiki price API and every profit figure already includes the 2% Grand Exchange tax.</p>

    <div class="stat" id="live" data-set-id="${set.setId}" data-set-name="${esc(set.name)}" data-items="${esc(JSON.stringify(set.items.map(i => i.id)))}">
      <h2>Live profit</h2>
      <p id="p2s">Loading buy pieces, sell set...</p>
      <p id="s2p">Loading buy set, sell pieces...</p>
      <p id="age" style="font-size:.85rem;color:#888"></p>
    </div>

    <h2>Pieces in the set</h2>
    <table class="p"><thead><tr><th>Piece</th><th>Buy (low)</th><th>Sell (high)</th></tr></thead><tbody>${rows}
      <tr><td><strong>${esc(set.name)}</strong></td><td data-buy="${set.setId}">-</td><td data-sell="${set.setId}">-</td></tr></tbody></table>

    <h2>How to flip the ${esc(set.name)}</h2>
    <ol>
      <li><strong>Buy pieces, sell set:</strong> buy all ${n} pieces, take them to a Grand Exchange Clerk, combine them into the set, then sell the set.</li>
      <li><strong>Buy set, sell pieces:</strong> buy the full set, ask a Clerk to split it, then sell each piece separately. Each sale pays its own 2% tax.</li>
    </ol>
    <p>The Grand Exchange tax is 2% of the sale price, rounded down per item, and capped at 5,000,000 coins per item. Buy limits (shown on the main tool) cap how many you can buy every 4 hours, so low-volume sets can look better than they trade.</p>

    <h2>Is it worth it?</h2>
    <p>A positive number only matters if the set trades often. Check the daily volume on the <a href="/">main Armour Flipper table</a> and be careful with sets marked "slow trading", because their last trade may be hours old.</p>
    <p>Not affiliated with Jagex. Prices are estimates from recent trades.</p>
    <script type="application/ld+json">${JSON.stringify(ld)}</script>
    <script src="/set-page.js?v=1"></script>
` + foot + `</body>\n</html>\n`;
  fs.writeFileSync(`sets/${s}.html`, html);
  urls.push({ loc: path, mod: today });
});

const idx = head('All OSRS Armour Sets to Flip | Armour Flipper', 'Every armour set tracked by Armour Flipper, with live Grand Exchange profit pages.', '/sets/') +
`    <h1>All OSRS armour sets</h1>
    <p>Pick a set to see its live flipping profit after the 2% Grand Exchange tax. For a sortable ranking of all sets, use the <a href="/">main tool</a>.</p>
    <ul>${sets.map(s => `<li><a href="/sets/${slug(s.name)}.html">${esc(s.name)}</a></li>`).join('\n')}</ul>
` + foot + `</body>\n</html>\n`;
fs.writeFileSync('sets/index.html', idx);

const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
  urls.map(u => `  <url><loc>${SITE}${u.loc}</loc><lastmod>${u.mod}</lastmod></url>`).join('\n') + `\n</urlset>\n`;
fs.writeFileSync('sitemap.xml', xml);
console.log(`Wrote ${sets.length} set pages, sets/index.html and sitemap.xml`);
