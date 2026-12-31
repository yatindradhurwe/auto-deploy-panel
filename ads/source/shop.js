// The demo customer website shown in the panel's live preview.
module.exports = (sale) => `<!doctype html><meta name=viewport content="width=device-width"><style>
*{box-sizing:border-box;margin:0}body{font:15px/1.45 Geist,system-ui,sans-serif;background:#fffaf5;color:#2b1d16}
.sale{background:#d9480f;color:#fff;text-align:center;padding:14px 10px;font-weight:700;font-size:17px}.sale small{display:block;font-weight:500;font-size:13px;opacity:.92}
nav{display:flex;justify-content:space-between;align-items:center;padding:16px 18px;font-weight:700;font-size:18px}nav i{font-style:normal;font-size:13px;font-weight:500}
.hero{margin:0 14px;border-radius:20px;padding:26px 20px;background:linear-gradient(140deg,#ffd9c2,#ffc0cb 60%,#f7a8c4)}
h1{font-size:27px;line-height:1.12;letter-spacing:-.02em}.hero p{margin:8px 0 16px}.b{display:inline-block;background:#2b1d16;color:#fff;border-radius:99px;padding:10px 18px;font-weight:600;font-size:14px}
.g{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:16px 14px}.c{background:#fff;border-radius:16px;padding:10px;font-size:13px}.c b{display:block;font-size:14px}.p{height:86px;border-radius:11px;margin-bottom:8px;display:grid;place-items:center;font-size:42px}
</style>${sale ? '<div class=sale>New Year Sale: 20% off<small>On every bouquet this week</small></div>' : ''}
<nav>Bloom<i>Shop&nbsp;&nbsp; Cart (2)</i></nav><div class=hero><h1>Fresh flowers, delivered today</h1><p>Hand-tied bouquets from local growers.</p><span class=b>Shop bouquets</span></div>
<div class=g><div class=c><div class=p style="background:#ffe3ec">🌷</div><b>Tulip bunch</b>₹499</div><div class=c><div class=p style="background:#fff0c9">🌻</div><b>Sunflowers</b>₹649</div>
<div class=c><div class=p style="background:#ffd9d9">🌹</div><b>Red roses</b>₹799</div><div class=c><div class=p style="background:#e4ecff">💐</div><b>Mixed bouquet</b>₹899</div></div>`
