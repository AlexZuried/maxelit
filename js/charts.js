/* Maxelit - charts.js
   Tiny dependency-free canvas charts (donut + line) with DPR scaling. */
'use strict';

(function () {
  function setupCanvas(canvas, height) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.parentElement.clientWidth || 320;
    const h = height || 200;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.height = h + 'px';
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    return { ctx, w, h };
  }

  function cssVar(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }

  /* Donut: segments = [{value, color, label}] */
  function donut(canvas, segments, opts) {
    opts = opts || {};
    const { ctx, w, h } = setupCanvas(canvas, opts.size || 190);
    const cx = w / 2, cy = h / 2;
    const outer = Math.min(w, h) / 2 - 6;
    const inner = outer - 16;
    const total = segments.reduce((a, s) => a + s.value, 0);
    ctx.clearRect(0, 0, w, h);

    // track
    ctx.beginPath();
    ctx.arc(cx, cy, (outer + inner) / 2, 0, Math.PI * 2);
    ctx.lineWidth = outer - inner;
    ctx.strokeStyle = cssVar('--surface-2', '#eee');
    ctx.stroke();

    if (total > 0) {
      let start = -Math.PI / 2;
      segments.forEach(s => {
        if (s.value <= 0) return;
        const angle = (s.value / total) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(cx, cy, (outer + inner) / 2, start, start + angle);
        ctx.lineWidth = outer - inner;
        ctx.lineCap = 'butt';
        ctx.strokeStyle = s.color;
        ctx.stroke();
        start += angle;
      });
    }

    // center text
    const center = opts.center || {};
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = cssVar('--ink', '#111');
    ctx.font = '800 ' + (opts.centerSize || 30) + 'px "Plus Jakarta Sans", Inter, sans-serif';
    ctx.fillText(center.value != null ? String(center.value) : '', cx, cy - 7);
    if (center.label) {
      ctx.fillStyle = cssVar('--muted', '#888');
      ctx.font = '600 12px Inter, sans-serif';
      ctx.fillText(center.label, cx, cy + 17);
    }
  }

  /* Line chart: points = [{x: label, y: number}] */
  function line(canvas, points, opts) {
    opts = opts || {};
    const height = opts.height || 210;
    const { ctx, w, h } = setupCanvas(canvas, height);
    const padL = 34, padR = 10, padT = 14, padB = 26;
    const iw = w - padL - padR, ih = h - padT - padB;
    ctx.clearRect(0, 0, w, h);

    const vals = points.map(p => p.y);
    const maxV = Math.max(1, ...vals);
    const niceMax = opts.max != null ? opts.max : Math.ceil(maxV / 5) * 5 || 5;
    const xStep = points.length > 1 ? iw / (points.length - 1) : iw;

    const gridColor = cssVar('--border', '#e5e5e5');
    const txtColor = cssVar('--muted', '#999');
    ctx.font = '600 10.5px Inter, sans-serif';
    ctx.fillStyle = txtColor;
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const gy = padT + ih - (g / 4) * ih;
      ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(w - padR, gy); ctx.stroke();
      const val = Math.round((g / 4) * niceMax);
      ctx.textAlign = 'right';
      ctx.fillText(String(val), padL - 6, gy + 3);
    }

    if (!points.length) return;

    const px = i => padL + i * xStep;
    const py = v => padT + ih - (v / niceMax) * ih;

    const color = opts.color || cssVar('--primary', '#4A3AFF');
    if (points.length > 1) {
      // area fill
      const grad = ctx.createLinearGradient(0, padT, 0, padT + ih);
      grad.addColorStop(0, color + '38');
      grad.addColorStop(1, color + '05');
      ctx.beginPath();
      ctx.moveTo(px(0), padT + ih);
      points.forEach((p, i) => ctx.lineTo(px(i), py(p.y)));
      ctx.lineTo(px(points.length - 1), padT + ih);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // line
      ctx.beginPath();
      points.forEach((p, i) => i ? ctx.lineTo(px(i), py(p.y)) : ctx.moveTo(px(i), py(p.y)));
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }

    // dots + x labels (show ~7 labels max)
    const every = Math.max(1, Math.ceil(points.length / 7));
    points.forEach((p, i) => {
      ctx.beginPath();
      ctx.arc(px(i), py(p.y), 3.4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = cssVar('--surface', '#fff');
      ctx.lineWidth = 1.6;
      ctx.stroke();
      if (i % every === 0) {
        ctx.fillStyle = txtColor;
        ctx.textAlign = 'center';
        ctx.fillText(p.x, px(i), h - 8);
      }
    });
  }

  window.MX = window.MX || {};
  window.MX.Charts = { donut, line };
})();
