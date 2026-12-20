/* ============================================================
 *  charts.js —— 轻量 Canvas 图表库（无第三方依赖，完全离线）
 *  提供：折线时间轴、横向条形图、环形占比图、散点图、直方图
 * ============================================================ */
(function (global) {
  "use strict";

  const C = {
    grid: "#22314a",
    axis: "#5a7292",
    text: "#8ea3c2",
    textBright: "#d7e2f2",
    upper: "#f87171",
    lower: "#60a5fa",
    brand: "#ff9a5c",
    green: "#34d399",
    purple: "#a78bfa",
    palette: ["#ff9a5c", "#60a5fa", "#34d399", "#a78bfa", "#f87171", "#fbbf24", "#22d3ee", "#f472b6", "#84cc16"],
  };

  const registry = new WeakMap(); // canvas -> draw(hover)

  function prep(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(rect.width || canvas.parentElement.clientWidth || 300, 120);
    const h = Math.max(rect.height || 260, 120);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function niceTicks(min, max, count) {
    if (!isFinite(min) || !isFinite(max)) return [0, 1];
    if (min === max) { min -= 1; max += 1; }
    const span = max - min;
    const step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const norm = step0 / mag;
    let step;
    if (norm < 1.5) step = 1 * mag;
    else if (norm < 3) step = 2 * mag;
    else if (norm < 7) step = 5 * mag;
    else step = 10 * mag;
    const ticks = [];
    const start = Math.ceil(min / step) * step;
    for (let v = start; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(6));
    if (ticks.length < 2) ticks.push(max);
    return ticks;
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function emptyState(ctx, w, h, msg) {
    ctx.fillStyle = C.text;
    ctx.font = "13px 'Microsoft YaHei',sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(msg || "暂无数据", w / 2, h / 2);
  }

  /* ---------------- 悬停交互 ---------------- */
  function bindHover(canvas, draw) {
    registry.set(canvas, draw);
    if (canvas.__hoverBound) return;
    canvas.__hoverBound = true;
    canvas.addEventListener("mousemove", (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const fn = registry.get(canvas);
      if (fn) fn({ mx, my });
    });
    canvas.addEventListener("mouseleave", () => {
      const fn = registry.get(canvas);
      if (fn) fn(null);
    });
  }

  /* ---------------- 折线时间轴 ---------------- */
  function timeline(canvas, records) {
    const draw = (hover) => {
      const { ctx, w, h } = prep(canvas);
      const padL = 48, padR = 18, padT = 20, padB = 40;
      if (!records.length) { emptyState(ctx, w, h); return; }

      const pts = records.map((r, i) => ({ r, x: i, y: Number(r.peakAngle) || 0 }));
      let minY = Math.min(...pts.map(p => p.y));
      let maxY = Math.max(...pts.map(p => p.y));
      if (minY === maxY) { minY -= 10; maxY += 10; }
      const yPad = (maxY - minY) * 0.12;
      minY -= yPad; maxY += yPad;

      const plotW = w - padL - padR;
      const plotH = h - padT - padB;
      const n = pts.length;
      const X = (i) => padL + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
      const Y = (v) => padT + plotH - ((v - minY) / (maxY - minY)) * plotH;

      // 网格 + y 轴
      const yTicks = niceTicks(minY, maxY, 5);
      ctx.strokeStyle = C.grid;
      ctx.fillStyle = C.text;
      ctx.font = "11px sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      yTicks.forEach(t => {
        const y = Y(t);
        if (y < padT - 1 || y > padT + plotH + 1) return;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        ctx.fillText(t + "°", padL - 8, y);
      });

      // 平均上限/下限参考线
      const uppers = records.map(r => Number(r.upperLimit)).filter(v => isFinite(v) && v > 0);
      const lowers = records.map(r => Number(r.lowerLimit)).filter(v => isFinite(v) && v > 0);
      function refLine(val, color, label) {
        if (!val || val < minY || val > maxY) return;
        const y = Y(val);
        ctx.save();
        ctx.setLineDash([6, 5]);
        ctx.strokeStyle = color;
        ctx.globalAlpha = .5;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        ctx.restore();
        ctx.fillStyle = color;
        ctx.font = "10px sans-serif";
        ctx.textAlign = "left";
        ctx.globalAlpha = .8;
        ctx.fillText(label, padL + 4, y - 7);
        ctx.globalAlpha = 1;
      }
      if (uppers.length) refLine(avg(uppers), C.upper, "平均上限");
      if (lowers.length) refLine(avg(lowers), C.lower, "平均下限");

      // 折线
      ctx.strokeStyle = "rgba(255,154,92,.55)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((p, i) => { const x = X(i), y = Y(p.y); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();

      // 数据点
      pts.forEach((p, i) => {
        const x = X(i), y = Y(p.y);
        const col = p.r.overType === "upper" ? C.upper : C.lower;
        ctx.beginPath();
        ctx.arc(x, y, hover && hover.idx === i ? 6 : 4, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.strokeStyle = "#0b1120";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      });

      // x 轴标签（日期）
      ctx.fillStyle = C.text;
      ctx.font = "10px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const step = Math.max(1, Math.ceil(n / 8));
      pts.forEach((p, i) => {
        if (i % step !== 0 && i !== n - 1) return;
        const label = shortDate(p.r.date);
        ctx.save();
        ctx.translate(X(i), padT + plotH + 8);
        if (n > 6) { ctx.rotate(-Math.PI / 6); ctx.textAlign = "right"; }
        ctx.fillText(label, 0, 0);
        ctx.restore();
      });

      // hover
      if (hover && hover.idx != null) drawTooltip(ctx, w, h, X(hover.idx), Y(pts[hover.idx].y), pts[hover.idx].r);

      canvas.__hit = (mx, my) => {
        let best = -1, bd = 1e9;
        pts.forEach((p, i) => { const d = Math.hypot(X(i) - mx, Y(p.y) - my); if (d < bd) { bd = d; best = i; } });
        return bd < 30 ? { idx: best } : null;
      };
    };
    bindHover(canvas, (hover) => {
      // 计算命中后再绘制高亮
      const h = hover && canvas.__hit ? canvas.__hit(hover.mx, hover.my) : null;
      draw(h);
    });
    draw(null);
  }

  function drawTooltip(ctx, w, h, x, y, r) {
    const lines = [
      `球型：${r.ballType}`,
      `峰值：${r.peakAngle}°（${r.overType === "upper" ? "超出上限" : "超出下限"}）`,
      `${r.overTime != null ? "超限时刻：距开始 " + r.overTime + "s" : "日期：" + r.date + (r.time ? " " + r.time : "")}`,
    ];
    if (r.overTime != null) lines.push(`日期：${r.date}${r.time ? " " + r.time : ""}`);
    if (r.upperLimit || r.lowerLimit) lines.push(`阈值：${r.lowerLimit || "-"}° ~ ${r.upperLimit || "-"}°`);
    ctx.font = "11px 'Microsoft YaHei',sans-serif";
    let tw = 0;
    lines.forEach(l => tw = Math.max(tw, ctx.measureText(l).width));
    const pad = 9, lh = 16;
    const bw = tw + pad * 2, bh = lines.length * lh + pad * 2 - 4;
    let bx = x + 12, by = y - bh - 8;
    if (bx + bw > w - 6) bx = x - bw - 12;
    if (by < 4) by = y + 14;
    ctx.save();
    roundRect(ctx, bx, by, bw, bh, 8);
    ctx.fillStyle = "rgba(13,23,40,.96)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,154,92,.6)";
    ctx.stroke();
    ctx.fillStyle = C.textBright;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    lines.forEach((l, i) => ctx.fillText(l, bx + pad, by + pad + i * lh));
    ctx.restore();
  }

  /* ---------------- 横向条形图 ---------------- */
  function barH(canvas, groups, opts) {
    opts = opts || {};
    const { ctx, w, h } = prep(canvas);
    if (!groups.length) { emptyState(ctx, w, h); return; }
    const padL = opts.padL || 92, padR = 54, padT = 8, padB = 8;
    const plotW = w - padL - padR;
    const rowH = (h - padT - padB) / groups.length;
    const barH = Math.min(rowH * 0.62, 26);
    const max = Math.max(...groups.map(g => g.value), 1);

    groups.forEach((g, i) => {
      const cy = padT + rowH * i + rowH / 2;
      const y = cy - barH / 2;
      // 轨道
      ctx.fillStyle = "rgba(36,52,79,.5)";
      roundRect(ctx, padL, y, plotW, barH, 6); ctx.fill();
      // 实际
      const bw = Math.max((g.value / max) * plotW, 2);
      const col = g.color || C.palette[i % C.palette.length];
      const grad = ctx.createLinearGradient(padL, 0, padL + bw, 0);
      grad.addColorStop(0, col);
      grad.addColorStop(1, shade(col, .55));
      ctx.fillStyle = grad;
      roundRect(ctx, padL, y, bw, barH, 6); ctx.fill();
      // 标签
      ctx.fillStyle = C.textBright;
      ctx.font = "12px 'Microsoft YaHei',sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(trunc(g.label, 8), padL - 10, cy);
      // 数值
      ctx.textAlign = "left";
      ctx.fillStyle = C.brand;
      ctx.font = "12px sans-serif";
      ctx.fillText(opts.fmt ? opts.fmt(g.value) : g.value, padL + bw + 8, cy);
    });
  }

  /* ---------------- 环形图 ---------------- */
  function donut(canvas, segments, centerLabel) {
    const { ctx, w, h } = prep(canvas);
    const total = segments.reduce((s, x) => s + x.value, 0);
    if (!total) { emptyState(ctx, w, h); return; }
    const cx = w / 2, cy = h / 2;
    const R = Math.min(w, h) * 0.34;
    const inner = R * 0.62;
    let start = -Math.PI / 2;
    segments.forEach((s) => {
      const ang = (s.value / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, R, start, start + ang);
      ctx.arc(cx, cy, inner, start + ang, start, true);
      ctx.closePath();
      ctx.fillStyle = s.color;
      ctx.fill();
      ctx.strokeStyle = "#0b1120";
      ctx.lineWidth = 2;
      ctx.stroke();
      start += ang;
    });
    // 中心文字
    ctx.fillStyle = C.textBright;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "700 26px sans-serif";
    ctx.fillText(total, cx, cy - 4);
    ctx.font = "11px 'Microsoft YaHei',sans-serif";
    ctx.fillStyle = C.text;
    ctx.fillText(centerLabel || "总记录", cx, cy + 16);

    // 图例
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "12px 'Microsoft YaHei',sans-serif";
    const lx = 14, ly = 16;
    segments.forEach((s, i) => {
      const y = ly + i * 22;
      ctx.fillStyle = s.color;
      roundRect(ctx, lx, y - 5, 10, 10, 3); ctx.fill();
      ctx.fillStyle = C.textBright;
      const pct = Math.round((s.value / total) * 100);
      ctx.fillText(`${s.label}  ${s.value}（${pct}%）`, lx + 18, y);
    });
  }

  /* ---------------- 散点图 ---------------- */
  function scatter(canvas, records) {
    const draw = (hover) => {
      const { ctx, w, h } = prep(canvas);
      const padL = 46, padR = 16, padT = 18, padB = 34;
      if (!records.length) { emptyState(ctx, w, h); return; }
      const xs = records.map(r => Number(r.overTime) || 0);
      const ys = records.map(r => Number(r.peakAngle) || 0);
      let xMin = Math.min(...xs), xMax = Math.max(...xs);
      let yMin = Math.min(...ys), yMax = Math.max(...ys);
      if (xMin === xMax) { xMin = 0; xMax = xMax || 1; }
      if (yMin === yMax) { yMin -= 10; yMax += 10; }
      const xp = (xMax - xMin) * 0.1, yp = (yMax - yMin) * 0.1;
      xMin = Math.max(0, xMin - xp); xMax += xp; yMin -= yp; yMax += yp;

      const plotW = w - padL - padR, plotH = h - padT - padB;
      const X = v => padL + ((v - xMin) / (xMax - xMin)) * plotW;
      const Y = v => padT + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

      const yTicks = niceTicks(yMin, yMax, 5);
      ctx.strokeStyle = C.grid; ctx.fillStyle = C.text;
      ctx.font = "11px sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
      yTicks.forEach(t => { const y = Y(t); if (y < padT - 1 || y > padT + plotH + 1) return;
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
        ctx.fillText(t + "°", padL - 8, y); });

      const xTicks = niceTicks(xMin, xMax, 5);
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      xTicks.forEach(t => { const x = X(t); if (x < padL - 1 || x > w - padR + 1) return;
        ctx.strokeStyle = C.grid; ctx.beginPath(); ctx.moveTo(x, padT); ctx.lineTo(x, padT + plotH); ctx.stroke();
        ctx.fillStyle = C.text; ctx.fillText(t + "s", x, padT + plotH + 8); });

      const maxCount = Math.max(...records.map(r => Number(r.count) || 1), 1);
      records.forEach((r, i) => {
        const x = X(Number(r.overTime) || 0), y = Y(Number(r.peakAngle) || 0);
        const rad = 5 + (Number(r.count) || 1) / maxCount * 8;
        const col = r.overType === "upper" ? C.upper : C.lower;
        ctx.beginPath();
        ctx.arc(x, y, hover && hover.idx === i ? rad + 3 : rad, 0, Math.PI * 2);
        ctx.fillStyle = col + "cc";
        ctx.fill();
        ctx.strokeStyle = "#0b1120"; ctx.lineWidth = 1.5; ctx.stroke();
      });

      if (hover && hover.idx != null) {
        const r = records[hover.idx];
        drawTooltip(ctx, w, h, X(Number(r.overTime) || 0), Y(Number(r.peakAngle) || 0), r);
      }
      canvas.__hit = (mx, my) => {
        let best = -1, bd = 1e9;
        records.forEach((r, i) => { const d = Math.hypot(X(Number(r.overTime) || 0) - mx, Y(Number(r.peakAngle) || 0) - my); if (d < bd) { bd = d; best = i; } });
        return bd < 24 ? { idx: best } : null;
      };
    };
    bindHover(canvas, (hover) => {
      const h = hover && canvas.__hit ? canvas.__hit(hover.mx, hover.my) : null;
      draw(h);
    });
    draw(null);
  }

  /* ---------------- 直方图 ---------------- */
  function histogram(canvas, records) {
    const { ctx, w, h } = prep(canvas);
    const vals = records.map(r => Number(r.peakAngle)).filter(v => isFinite(v));
    if (!vals.length) { emptyState(ctx, w, h); return; }
    const padL = 40, padR = 14, padT = 16, padB = 34;
    let min = Math.min(...vals), max = Math.max(...vals);
    if (min === max) { min -= 5; max += 5; }
    let lo = Math.floor(min / 10) * 10, hi = Math.ceil(max / 10) * 10;
    if (lo === hi) hi = lo + 10;
    const binW = 10;
    const binCount = Math.max(1, (hi - lo) / binW);
    const bins = new Array(binCount).fill(0);
    vals.forEach(v => { let b = Math.floor((v - lo) / binW); b = Math.max(0, Math.min(binCount - 1, b)); bins[b]++; });
    const maxBin = Math.max(...bins, 1);

    const plotW = w - padL - padR, plotH = h - padT - padB;
    const bw = plotW / binCount;
    const Y = v => padT + plotH - (v / maxBin) * plotH;

    // y 刻度
    ctx.strokeStyle = C.grid; ctx.fillStyle = C.text;
    ctx.font = "11px sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
    niceTicks(0, maxBin, 4).forEach(t => {
      if (t > maxBin + 0.001) return;
      const y = Y(t);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillText(Math.round(t), padL - 8, y);
    });

    bins.forEach((c, i) => {
      const x = padL + i * bw + 2;
      const bh = (c / maxBin) * plotH;
      const y = padT + plotH - bh;
      const col = (lo + i * binW) >= 150 ? C.upper : C.brand;
      const grad = ctx.createLinearGradient(0, y, 0, padT + plotH);
      grad.addColorStop(0, col);
      grad.addColorStop(1, shade(col, .35));
      ctx.fillStyle = c ? grad : "rgba(36,52,79,.4)";
      roundRect(ctx, x, c ? y : padT + plotH - 2, Math.max(bw - 4, 1), c ? bh : 2, 4);
      ctx.fill();
      if (c) {
        ctx.fillStyle = C.textBright; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
        ctx.font = "11px sans-serif";
        ctx.fillText(c, x + (bw - 4) / 2, y - 2);
      }
      // x 标签
      ctx.save();
      ctx.fillStyle = C.text; ctx.font = "10px sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "top";
      ctx.fillText(lo + i * binW, x + (bw - 4) / 2, padT + plotH + 8);
      ctx.restore();
    });
    // x 轴标题
    ctx.fillStyle = C.text; ctx.font = "11px sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "top";
    ctx.fillText("峰值角度(°)", w - padR, padT + plotH + 20);
  }

  /* ---------------- 工具 ---------------- */
  function avg(a) { return a.reduce((s, x) => s + x, 0) / a.length; }
  function trunc(s, n) { return s && s.length > n ? s.slice(0, n - 1) + "…" : s; }
  function shortDate(d) { if (!d) return ""; const parts = String(d).split("-"); return parts.length === 3 ? `${+parts[1]}/${+parts[2]}` : d; }
  function shade(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    r = Math.round(r * f); g = Math.round(g * f); b = Math.round(b * f);
    return `rgb(${r},${g},${b})`;
  }

  global.Charts = { timeline, barH, donut, scatter, histogram, C };
})(window);
