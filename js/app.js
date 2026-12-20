/* ============================================================
 *  app.js —— 乒乓球肘关节臂角训练数据平台 主逻辑
 * ------------------------------------------------------------
 *  数据存储：浏览器 localStorage（本地，不上传）
 *  AI：本地 Ollama 小模型 / 云端 OpenAI 兼容大模型 / 规则兜底
 * ============================================================ */
(function () {
  "use strict";

  const STORE_KEY = "ppq_arm_angle_records_v1";
  const CFG_KEY = "ppq_ai_config_v1";
  const BALL_PRESETS = ["正手攻球", "反手推挡", "正手拉球（弧圈）", "反手拉球", "搓球", "发球", "正手防守（挡球）", "多球训练", "综合练习"];

  // 参考角度标准（摘自实践报告）
  const STD = {
    backswing: "引拍阶段：大臂与小臂夹角约 100°–160°",
    hit: "击球瞬间：夹角约 70°–90°",
    hysteresis: "装置以 ±5° 滞回区间判定超限，并累计超限次数",
  };

  /* ---------------- 状态 ---------------- */
  let records = [];
  let filters = { player: "", ball: "", type: "", from: "", to: "", split: false };
  let editingId = null;
  let activeView = "input";

  /* ---------------- 工具 ---------------- */
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const num = (v) => (v === "" || v == null || isNaN(v) ? null : Number(v));
  const uid = () => "r_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const fmt = (v, d = 1) => (v == null || !isFinite(v) ? "—" : (Math.round(v * 10 ** d) / 10 ** d).toString());
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

  function toast(msg, ms = 2200) {
    const t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(t.__timer);
    t.__timer = setTimeout(() => (t.hidden = true), ms);
  }

  /* ---------------- 存储 ---------------- */
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      records = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(records)) records = [];
    } catch (e) { records = []; }
    // 兼容旧版本记录：旧字段 duration（超限持续时间）迁移为 overTime（超限时刻），避免显示为「—」
    let migrated = 0;
    records.forEach(r => {
      if (r && r.overTime == null && r.duration != null) {
        r.overTime = num(r.duration);
        delete r.duration;
        migrated++;
      }
    });
    if (migrated) {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(records)); } catch (e) {}
    }
  }
  function save() {
    localStorage.setItem(STORE_KEY, JSON.stringify(records));
    updateSidebar();
  }
  function loadCfg() {
    try { return JSON.parse(localStorage.getItem(CFG_KEY) || "{}"); } catch (e) { return {}; }
  }
  function saveCfg(cfg) { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); }

  function updateSidebar() {
    $("sideCount").textContent = records.length;
    $("sideStorage").textContent = records.length ? "已保存" : "空";
  }

  /* ---------------- 导航 ---------------- */
  const VIEW_META = {
    input: ["录入训练记录", "记录每次训练中的训练人、球型、超限时刻与峰值角度"],
    dashboard: ["数据可视化", "多维度图表洞察训练中的臂角超限情况"],
    records: ["记录管理", "搜索、编辑、删除、导入导出全部训练记录"],
    ai: ["AI 训练建议", "调用本地/云端模型，基于训练数据自动生成建议"],
    guide: ["使用说明", "字段含义、部署方式与判据依据"],
  };
  function switchView(name) {
    activeView = name;
    $$(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.view === name));
    $$(".view").forEach(v => (v.hidden = v.id !== "view-" + name));
    const meta = VIEW_META[name] || ["", ""];
    $("viewTitle").textContent = meta[0];
    $("viewSub").textContent = meta[1];
    if (name === "dashboard") renderDashboard();
    if (name === "records") renderTable();
    if (name === "ai") { initAiView(); }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /* ============================================================
   *  录入
   * ============================================================ */
  function initForm() {
    $("fDate").value = todayStr();
    const now = new Date();
    $("fTime").value = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

    $("fBallType").addEventListener("change", () => {
      $("customBallRow").hidden = $("fBallType").value !== "__custom__";
      if ($("fBallType").value === "__custom__") $("fBallCustom").focus();
    });

    // 超限类型联动阈值默认值提示
    $("fOverType").addEventListener("change", () => {
      const t = $("fOverType").value;
      if (t === "upper") { if (!$("fUpper").value) $("fUpper").value = 160; }
      else { if (!$("fLower").value) $("fLower").value = 100; }
    });

    $("recordForm").addEventListener("submit", onSubmitRecord);
    $("btnResetForm").addEventListener("click", resetForm);
    $("btnDemo").addEventListener("click", () => { if (records.length && !confirm("加载演示数据会追加到现有记录，继续？")) return; loadDemo(); });
    $("btnClearAll").addEventListener("click", () => {
      if (!confirm("确定清空全部 " + records.length + " 条记录？此操作不可恢复。")) return;
      records = []; save(); refreshAll(); toast("已清空全部记录");
    });
  }

  function resetForm() {
    $("recordForm").reset();
    $("fDate").value = todayStr();
    $("customBallRow").hidden = true;
    $("fOverType").value = "upper";
  }

  function onSubmitRecord(e) {
    e.preventDefault();
    let ballType = $("fBallType").value;
    if (ballType === "__custom__") ballType = ($("fBallCustom").value || "").trim();
    if (!ballType) { toast("请填写自定义球型名称"); return; }

    const peak = num($("fPeak").value);
    if (peak == null || peak < 0 || peak > 200) { toast("请输入 0–200 之间的峰值角度"); return; }

    const overType = $("fOverType").value;
    const upper = num($("fUpper").value);
    const lower = num($("fLower").value);

    // 一致性提醒
    if (overType === "upper" && upper != null && peak <= upper) {
      if (!confirm(`峰值角度 ${peak}° 并未高于上限 ${upper}°，仍要按「超出上限」保存吗？`)) return;
    }
    if (overType === "lower" && lower != null && peak >= lower) {
      if (!confirm(`峰值角度 ${peak}° 并未低于下限 ${lower}°，仍要按「超出下限」保存吗？`)) return;
    }

    const rec = {
      id: uid(),
      date: $("fDate").value || todayStr(),
      time: $("fTime").value || "",
      player: ($("fPlayer").value || "").trim(),
      ballType,
      overType,
      peakAngle: peak,
      upperLimit: upper,
      lowerLimit: lower,
      overTime: num($("fOverTime").value),
      count: num($("fCount").value),
      note: ($("fNote").value || "").trim(),
      createdAt: Date.now(),
    };
    records.push(rec);
    save();
    // 保留日期、球型、阈值，方便连续录入
    $("fPeak").value = ""; $("fOverTime").value = ""; $("fCount").value = ""; $("fNote").value = "";
    renderRecent();
    refreshFilterOptions();
    toast("✅ 已添加：" + ballType + " " + peak + "°");
  }

  function renderRecent() {
    const box = $("recentList");
    const list = records.slice(-8).reverse();
    if (!list.length) { box.innerHTML = '<p class="hint">还没有记录。填写左侧表单添加第一条，或点击下方「加载演示数据」体验。</p>'; return; }
    box.innerHTML = list.map(r => `
      <div class="mini-item">
        <div>
          <div class="mi-main">${esc(r.ballType)} · <b>${fmt(r.peakAngle)}°</b>
            <span class="badge ${r.overType}">${r.overType === "upper" ? "超上限" : "超下限"}</span>
          </div>
          <div class="mi-sub">${esc(r.date)}${r.time ? " " + esc(r.time) : ""}${r.overTime != null ? " · 超限时刻 " + fmt(r.overTime) + "s" : ""}${r.player ? " · " + esc(r.player) : ""}</div>
        </div>
        <button class="icon-btn del" onclick="PPQ.deleteRecord('${r.id}')">删除</button>
      </div>`).join("");
  }

  /* ============================================================
   *  可视化
   * ============================================================ */
  function getFiltered() {
    return records.filter(r => {
      if (filters.player) {
        const pn = (r.player || "").trim() || "未署名";
        const want = filters.player === "__unset__" ? "未署名" : filters.player;
        if (pn !== want) return false;
      }
      if (filters.ball && r.ballType !== filters.ball) return false;
      if (filters.type && r.overType !== filters.type) return false;
      if (filters.from && r.date < filters.from) return false;
      if (filters.to && r.date > filters.to) return false;
      return true;
    }).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")) || a.createdAt - b.createdAt);
  }

  function refreshFilterOptions() {
    const balls = Array.from(new Set(records.map(r => r.ballType))).sort();
    const sel = $("fltBall");
    const cur = sel.value;
    sel.innerHTML = '<option value="">全部球型</option>' + balls.map(b => `<option value="${escAttr(b)}">${esc(b)}</option>`).join("");
    sel.value = cur;

    const named = Array.from(new Set(records.map(r => (r.player || "").trim()).filter(Boolean))).sort();
    const hasUnset = records.some(r => !(r.player || "").trim());
    const psel = $("fltPlayer");
    const pcur = psel.value;
    let opts = '<option value="">全部训练人</option>';
    opts += named.map(p => `<option value="${escAttr(p)}">${esc(p)}</option>`).join("");
    if (hasUnset) opts += '<option value="__unset__">未署名（无训练人）</option>';
    psel.innerHTML = opts;
    psel.value = pcur;
  }

  function renderDashboard() {
    refreshFilterOptions();
    const data = getFiltered();

    // KPI
    $("kpiTotal").textContent = data.length;
    const peaks = data.map(r => num(r.peakAngle)).filter(v => v != null);
    const ots = data.map(r => num(r.overTime)).filter(v => v != null);
    const up = data.filter(r => r.overType === "upper").length;
    const low = data.filter(r => r.overType === "lower").length;
    $("kpiAvgPeak").textContent = peaks.length ? fmt(avg(peaks)) + "°" : "—";
    $("kpiAvgDur").textContent = ots.length ? fmt(avg(ots)) + "s" : "—";
    $("kpiSplit").innerHTML = `<span style="color:var(--red)">${up}</span> / <span style="color:var(--blue)">${low}</span>`;
    $("kpiMaxPeak").textContent = peaks.length ? fmt(Math.max(...peaks)) + "°" : "—";
    $("kpiSumDur").textContent = ots.length ? fmt(Math.max(...ots)) + "s" : "—";

    // 图表
    Charts.timeline($("chartTimeline"), data);

    // 各球型平均峰值
    const byBall = groupBy(data, r => r.ballType);
    const ballAvg = Object.entries(byBall).map(([label, rs]) => ({
      label, value: +avg(rs.map(r => num(r.peakAngle) || 0)).toFixed(1),
    })).sort((a, b) => b.value - a.value);
    Charts.barH($("chartBallAvg"), ballAvg, { fmt: v => v + "°" });

    // 超出类型占比
    Charts.donut($("chartTypeDonut"), [
      { label: "超出上限", value: up, color: Charts.C.upper },
      { label: "超出下限", value: low, color: Charts.C.lower },
    ], "总记录");

    // 散点
    Charts.scatter($("chartScatter"), data);

    // 直方图
    Charts.histogram($("chartHist"), data);

    // 各球型超限次数
    const ballCount = Object.entries(byBall).map(([label, rs]) => {
      const c = rs.reduce((s, r) => s + (num(r.count) || 0), 0);
      return { label, value: c || rs.length };
    }).sort((a, b) => b.value - a.value);
    Charts.barH($("chartBallCount"), ballCount, { fmt: v => v + "次" });

    // 按训练人分组显示（每人一卡）
    renderPlayerGroups(data);
  }

  function renderPlayerGroups(data) {
    const box = $("playerGroups");
    if (!filters.split) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    const byPlayer = groupBy(data, r => ((r.player || "").trim() || "未署名"));
    const names = Object.keys(byPlayer).sort();
    if (!names.length) { box.innerHTML = '<p class="hint">当前筛选下没有数据。</p>'; return; }
    box.innerHTML = names.map((name, idx) => {
      const rs = byPlayer[name];
      const peaks = rs.map(r => num(r.peakAngle)).filter(v => v != null);
      const ots = rs.map(r => num(r.overTime)).filter(v => v != null);
      const upP = rs.filter(r => r.overType === "upper").length;
      const lowP = rs.filter(r => r.overType === "lower").length;
      const cnt = rs.reduce((s, r) => s + (num(r.count) || 0), 0);
      const byBall = groupBy(rs, r => r.ballType);
      const ballLines = Object.entries(byBall).map(([b, xs]) => {
        const bp = xs.map(x => num(x.peakAngle)).filter(v => v != null);
        return `<span><b>${esc(b)}</b> ${fmt(avg(bp))}° (${xs.length})</span>`;
      }).join("　");
      return `<div class="card player-card">
        <div class="player-card-head">
          <div class="pc-name">${esc(name)}</div>
          <div class="pc-cnt">${rs.length} 条</div>
        </div>
        <div class="pc-stats">
          <div class="pc-stat"><span class="lbl">平均峰值</span><span class="val">${peaks.length ? fmt(avg(peaks)) + "°" : "—"}</span></div>
          <div class="pc-stat"><span class="lbl">平均超限时刻</span><span class="val">${ots.length ? fmt(avg(ots)) + "s" : "—"}</span></div>
          <div class="pc-stat"><span class="lbl">超上限/超下限</span><span class="val"><span class="red">${upP}</span> / <span class="blue">${lowP}</span></span></div>
          <div class="pc-stat"><span class="lbl">累计超限次数</span><span class="val">${cnt || "—"}</span></div>
        </div>
        <div class="pc-chart"><canvas id="pcChart_${idx}"></canvas></div>
        <div class="pc-balls">${ballLines}</div>
      </div>`;
    }).join("");
    names.forEach((name, idx) => {
      const rs = byPlayer[name].slice().sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")) || a.createdAt - b.createdAt);
      Charts.timeline($("pcChart_" + idx), rs);
    });
  }

  function initDashboardFilters() {
    $("fltPlayer").addEventListener("change", () => { filters.player = $("fltPlayer").value; renderDashboard(); });
    $("fltBall").addEventListener("change", () => { filters.ball = $("fltBall").value; renderDashboard(); });
    $("fltType").addEventListener("change", () => { filters.type = $("fltType").value; renderDashboard(); });
    $("fltFrom").addEventListener("change", () => { filters.from = $("fltFrom").value; renderDashboard(); });
    $("fltTo").addEventListener("change", () => { filters.to = $("fltTo").value; renderDashboard(); });
    $("fltSplit").addEventListener("change", () => { filters.split = $("fltSplit").checked; renderDashboard(); });
    $("btnResetFilter").addEventListener("click", () => {
      filters = { player: "", ball: "", type: "", from: "", to: "", split: false };
      $("fltPlayer").value = ""; $("fltBall").value = ""; $("fltType").value = ""; $("fltFrom").value = ""; $("fltTo").value = "";
      $("fltSplit").checked = false;
      renderDashboard();
    });
  }

  /* ============================================================
   *  记录管理
   * ============================================================ */
  function renderTable() {
    const q = ($("searchBox").value || "").trim().toLowerCase();
    const list = records.slice().sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")) || b.createdAt - a.createdAt)
      .filter(r => !q || [r.ballType, r.player, r.note].join(" ").toLowerCase().includes(q));
    const tb = $("recordTbody");
    $("tableEmpty").hidden = list.length > 0;
    tb.innerHTML = list.map(r => `
      <tr>
        <td>${esc(r.date)}</td>
        <td>${esc(r.time || "—")}</td>
        <td>${esc(r.player || "—")}</td>
        <td>${esc(r.ballType)}</td>
        <td><span class="badge ${r.overType}">${r.overType === "upper" ? "超上限" : "超下限"}</span></td>
        <td><b>${fmt(r.peakAngle)}°</b></td>
        <td>${r.upperLimit != null ? fmt(r.upperLimit) + "°" : "—"}</td>
        <td>${r.lowerLimit != null ? fmt(r.lowerLimit) + "°" : "—"}</td>
        <td>${r.overTime != null ? fmt(r.overTime) + "s" : "—"}</td>
        <td>${r.count != null ? r.count : "—"}</td>
        <td title="${escAttr(r.note || "")}">${esc(trunc(r.note, 12)) || "—"}</td>
        <td class="actions">
          <button class="icon-btn" onclick="PPQ.editRecord('${r.id}')">编辑</button>
          <button class="icon-btn del" onclick="PPQ.deleteRecord('${r.id}')">删除</button>
        </td>
      </tr>`).join("");
  }

  function editRecord(id) {
    const r = records.find(x => x.id === id);
    if (!r) return;
    editingId = id;
    const fields = [
      ["日期", "date", r.date, "date"],
      ["时间", "time", r.time, "time"],
      ["训练者", "player", r.player, "text"],
      ["当前球型", "ballType", r.ballType, "text"],
      ["超出类型", "overType", r.overType, "select"],
      ["峰值角度(°)", "peakAngle", r.peakAngle, "number"],
      ["上限(°)", "upperLimit", r.upperLimit, "number"],
      ["下限(°)", "lowerLimit", r.lowerLimit, "number"],
      ["超限时刻(距开始秒)", "overTime", r.overTime, "number"],
      ["超限次数", "count", r.count, "number"],
    ];
    $("editFields").innerHTML = fields.map(([label, key, val, type]) => {
      if (type === "select") {
        return `<label>${label}<select data-key="${key}">
          <option value="upper" ${val === "upper" ? "selected" : ""}>超出上限</option>
          <option value="lower" ${val === "lower" ? "selected" : ""}>超出下限</option></select></label>`;
      }
      return `<label>${label}<input type="${type}" data-key="${key}" value="${val == null ? "" : escAttr(String(val))}" /></label>`;
    }).join("") + `<label style="grid-column:1/-1">备注<textarea data-key="note" rows="2">${esc(r.note || "")}</textarea></label>`;
    $("editModal").hidden = false;
  }

  function saveEdit() {
    const r = records.find(x => x.id === editingId);
    if (!r) return;
    $$("#editFields [data-key]").forEach(el => {
      const k = el.dataset.key;
      let v = el.value;
      if (["peakAngle", "upperLimit", "lowerLimit", "overTime", "count"].includes(k)) v = num(v);
      r[k] = v;
    });
    save(); closeModal(); renderTable(); renderRecent(); refreshFilterOptions();
    toast("已保存修改");
  }
  function closeModal() { $("editModal").hidden = true; editingId = null; }

  function deleteRecord(id) {
    const r = records.find(x => x.id === id);
    if (!r) return;
    if (!confirm("删除这条记录？\n" + r.date + " " + r.ballType + " " + r.peakAngle + "°")) return;
    records = records.filter(x => x.id !== id);
    save(); refreshAll();
    toast("已删除");
  }

  /* ---------------- 导入导出 ---------------- */
  function exportAll() {
    if (!records.length) { toast("没有可导出的记录"); return; }
    const blob = new Blob([JSON.stringify(records, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `乒乓球臂角训练记录_${todayStr()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast("已导出 " + records.length + " 条记录");
  }
  function importFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const arr = JSON.parse(reader.result);
        if (!Array.isArray(arr)) throw new Error("格式错误");
        let added = 0;
        arr.forEach(r => {
          if (r && r.ballType && r.peakAngle != null) {
            records.push({ id: uid(), date: r.date || todayStr(), time: r.time || "", player: r.player || "",
              ballType: r.ballType, overType: r.overType === "lower" ? "lower" : "upper",
              peakAngle: num(r.peakAngle), upperLimit: num(r.upperLimit), lowerLimit: num(r.lowerLimit),
              overTime: num(r.overTime != null ? r.overTime : r.duration), count: num(r.count), note: r.note || "", createdAt: Date.now() });
            added++;
          }
        });
        save(); refreshAll();
        toast(`已导入 ${added} 条记录`);
      } catch (e) { toast("导入失败：文件不是有效的 JSON"); }
    };
    reader.readAsText(file);
  }

  /* ============================================================
   *  AI 训练建议
   * ============================================================ */
  function initAiView() {
    const cfg = loadCfg();
    if (cfg.mode) $("aiMode").value = cfg.mode;
    if (cfg.localUrl) $("aiLocalUrl").value = cfg.localUrl;
    if (cfg.localModel) $("aiLocalModel").value = cfg.localModel;
    if (cfg.cloudUrl) $("aiCloudUrl").value = cfg.cloudUrl;
    if (cfg.cloudModel) $("aiCloudModel").value = cfg.cloudModel;
    if (cfg.cloudKey) $("aiCloudKey").value = cfg.cloudKey;
    toggleAiMode();
    if (location.protocol === "file:") {
      setStatus($("aiStatus"), "当前以本地文件方式打开：可视化可用，但调用本地/云端模型建议用「启动.bat」以 http 方式打开，避免浏览器跨域限制。", "err");
    }
  }

  function toggleAiMode() {
    const mode = $("aiMode").value;
    $("localBox").hidden = mode !== "local";
    $("cloudBox").hidden = mode !== "cloud";
  }

  function persistAiCfg() {
    saveCfg({
      mode: $("aiMode").value,
      localUrl: $("aiLocalUrl").value.trim(),
      localModel: $("aiLocalModel").value.trim(),
      cloudUrl: $("aiCloudUrl").value.trim(),
      cloudModel: $("aiCloudModel").value.trim(),
      cloudKey: $("aiCloudKey").value,
    });
  }

  function currentAiData() {
    return $("aiScope").value === "filtered" ? getFiltered() : records.slice();
  }

  // ---- 前置提示词生成 ----
  function buildPrompt(data) {
    const byBall = groupBy(data, r => r.ballType);
    const stats = computeStats(data);
    const ballLines = Object.entries(byBall).map(([ball, rs]) => {
      const p = rs.map(r => num(r.peakAngle)).filter(v => v != null);
      const ot = rs.map(r => num(r.overTime)).filter(v => v != null);
      const upB = rs.filter(r => r.overType === "upper").length;
      const lowB = rs.filter(r => r.overType === "lower").length;
      const cnt = rs.reduce((s, r) => s + (num(r.count) || 0), 0);
      return `- ${ball}：记录 ${rs.length} 条，平均峰值 ${fmt(avg(p))}°，区间 ${p.length ? fmt(Math.min(...p)) + "~" + fmt(Math.max(...p)) : "—"}°，超上限 ${upB} 次 / 超下限 ${lowB} 次，累计超限次数 ${cnt}${ot.length ? "，超限时刻 " + fmt(Math.min(...ot)) + "~" + fmt(Math.max(...ot)) + "s" : ""}`;
    }).join("\n");

    // 分训练人统计（当数据涉及多个训练人时）
    const byPlayer = groupBy(data, r => (r.player || "").trim() || "未署名");
    const playerLines = Object.keys(byPlayer).length > 1
      ? Object.entries(byPlayer).map(([name, rs]) => {
          const p = rs.map(r => num(r.peakAngle)).filter(v => v != null);
          const upP = rs.filter(r => r.overType === "upper").length;
          const lowP = rs.filter(r => r.overType === "lower").length;
          return `- ${name}：记录 ${rs.length} 条，平均峰值 ${fmt(avg(p))}°，超上限 ${upP} 次 / 超下限 ${lowP} 次`;
        }).join("\n")
      : "";

    // 明细（最多 60 条，避免过长）
    const detailLines = data.slice(-60).map(r =>
      `| ${r.date}${r.time ? " " + r.time : ""} | ${(r.player || "-")} | ${r.ballType} | ${r.overType === "upper" ? "超上限" : "超下限"} | ${fmt(r.peakAngle)}° | ${r.lowerLimit != null || r.upperLimit != null ? (r.lowerLimit != null ? r.lowerLimit : "-") + "~" + (r.upperLimit != null ? r.upperLimit : "-") : "-"} | ${r.overTime != null ? "距开始" + fmt(r.overTime) + "s" : "-"} | ${r.count != null ? r.count : "-"} |`
    ).join("\n");

    const prompt =
`# 角色
你是一名资深的乒乓球专业技术教练，同时精通运动生物力学与动作姿态分析，擅长依据量化数据为运动员制定可执行的改进训练方案。

# 任务
请根据下面提供的「乒乓球肘关节大臂—小臂夹角」训练监测数据，分析训练者的挥拍姿态问题，并给出具体、可执行的 AI 训练建议。

# 判据参考（来自监测装置设计标准）
- ${STD.backswing}
- ${STD.hit}
- ${STD.hysteresis}
- 超出上限：峰值角度高于设定上限阈值；超出下限：峰值角度低于设定下限阈值。
- 说明：「超限时刻」是发生超限时距本次训练开始的秒数（数据记录器只记录这个时间点，不代表超限持续时间）。

# 数据概况
- 记录总数：${data.length} 条
- 训练日期范围：${stats.dateFrom || "—"} ~ ${stats.dateTo || "—"}
- 涉及训练人：${Object.keys(byPlayer).join("、")}
- 平均峰值角度：${fmt(stats.avgPeak)}°
- 峰值角度范围：${fmt(stats.minPeak)}° ~ ${fmt(stats.maxPeak)}°
- 超上限记录：${stats.upper} 条；超下限记录：${stats.lower} 条

# 各球型统计
${ballLines || "（无按球型分类数据）"}
${playerLines ? "\n# 各训练人统计\n" + playerLines : ""}

# 训练记录明细
| 日期 | 训练人 | 球型 | 超出类型 | 峰值角度 | 阈值下限~上限 | 超限时刻 | 超限次数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
${detailLines || "| - | - | - | - | - | - | - | - |"}

# 输出要求
请用简体中文，分以下小节输出，条理清晰、切实可行：
1. **总体诊断**：概括最突出的挥拍角度问题（如普遍超上限=挥拍幅度过大/肘部外展过度，普遍超下限=动作幅度不足/引拍不充分）。若涉及多位训练人，请指出各人的差异。
2. **分球型分析**：逐一指出各球型存在的角度偏差与可能成因。
3. **重点改进项**：按优先级列出 3–5 条最需要纠正的问题。
4. **训练建议**：给出具体的专项练习方法、组数/次数、动作要领与自检标准（尽量结合装置可回读的数值区间）。
5. **阶段性目标**：给出未来 2–4 周可量化的改进目标（例如把某球型平均峰值控制到 100°–160°、击球瞬间 70°–90° 区间）。
不要编造数据中没有的指标；如数据不足以判断，请明确指出。`;

    return prompt;
  }

  async function runAI() {
    const data = currentAiData();
    const prompt = buildPrompt(data);
    const mode = $("aiMode").value;
    persistAiCfg();
    const status = $("aiStatus");
    const out = $("aiOutput");

    if (!data.length) {
      toast("暂无训练数据，请先录入记录");
      setStatus(status, "暂无数据可供分析，请先录入训练记录。", "err");
      return;
    }

    setStatus(status, "正在调用模型生成建议…", "");
    out.innerHTML = '<p class="hint"><span class="spinner"></span>模型思考中，请稍候…</p>';

    try {
      let text;
      if (mode === "local") text = await callOllama(prompt);
      else text = await callCloud(prompt);
      out.innerHTML = renderMarkdown(text);
      setStatus(status, "✅ 已由模型生成完成。", "ok");
    } catch (err) {
      // 兜底：规则分析 + 提供可复制的前置提示词，引导用户去其它 AI 获取回答
      const fb = ruleBasedAdvice(data);
      out.innerHTML = renderFallbackPanel(err, prompt, fb);
      bindFallbackPanel(prompt);
      setStatus(status, "模型调用失败，已给出规则兜底建议，并提供可复制的 AI 提示词。", "err");
    }
  }

  /* ---- 模型不可用时的兜底面板：展示前置提示词 + 引导去其它 AI ---- */
  const OTHER_AI = [
    { name: "DeepSeek", url: "https://chat.deepseek.com/" },
    { name: "Kimi", url: "https://kimi.moonshot.cn/" },
    { name: "通义千问", url: "https://tongyi.aliyun.com/qianwen/" },
    { name: "豆包", url: "https://www.doubao.com/chat/" },
    { name: "ChatGPT", url: "https://chatgpt.com/" },
    { name: "腾讯元宝", url: "https://yuanbao.tencent.com/chat" },
  ];

  function renderFallbackPanel(err, prompt, fb) {
    const links = OTHER_AI.map(a =>
      `<a class="ai-link" href="${a.url}" target="_blank" rel="noopener noreferrer">${esc(a.name)} ↗</a>`
    ).join("");
    const promptEsc = esc(prompt);
    return `
    <div class="fallback-panel">
      <div class="fb-warn">⚠ 未能连接模型：${esc(err.message || err)}</div>

      <div class="fb-section">
        <div class="fb-title">① 这里有一份可直接使用的「前置提示词」</div>
        <p class="fb-desc">复制下面的提示词，粘贴到任意 AI 对话网站，即可获得同等的训练建议。</p>
        <textarea id="fbPrompt" class="fb-prompt" readonly rows="12">${promptEsc}</textarea>
        <div class="fb-actions">
          <button class="btn primary small" id="fbCopy">📋 复制提示词</button>
          <span class="fb-copied" id="fbCopied" hidden>✅ 已复制</span>
        </div>
      </div>

      <div class="fb-section">
        <div class="fb-title">② 前往任一 AI 网站，粘贴并发送</div>
        <p class="fb-desc">点击打开（会在新标签页），登录后直接 <b>Ctrl+V</b> 粘贴并发送即可。</p>
        <div class="fb-links">${links}</div>
        <p class="fb-tip">提示：在 AI 网站输入框按 <b>Ctrl+V</b> 粘贴；部分网站可能会限制超长文本，可分段粘贴。</p>
      </div>

      <div class="fb-section">
        <div class="fb-title">③ 也可以先看看本站的规则分析（无需联网）</div>
        <details class="fb-details">
          <summary>展开本站基于规则的本地分析建议</summary>
          <div class="ai-output">${renderMarkdown(fb)}</div>
        </details>
      </div>
    </div>`;
  }

  function bindFallbackPanel(prompt) {
    const btn = $("fbCopy");
    const ta = $("fbPrompt");
    if (!btn || !ta) return;
    // 点击文本框即全选，方便手动复制
    ta.addEventListener("click", () => ta.select());
    btn.addEventListener("click", async () => {
      let ok = false;
      try {
        await navigator.clipboard.writeText(prompt);
        ok = true;
      } catch (e) {
        try {
          ta.focus(); ta.select();
          ok = document.execCommand("copy");
        } catch (e2) { ok = false; }
      }
      const tip = $("fbCopied");
      if (tip) {
        tip.hidden = false;
        clearTimeout(tip.__t);
        tip.__t = setTimeout(() => (tip.hidden = true), 2600);
      }
      toast(ok ? "提示词已复制，去 AI 网站粘贴即可" : "复制失败，请手动全选文本后复制");
      if (!ok) { ta.focus(); ta.select(); }
    });
  }

  async function callOllama(prompt) {
    let url = ($("aiLocalUrl").value || "http://localhost:11434").trim().replace(/\/+$/, "");
    const model = ($("aiLocalModel").value || "qwen2.5:3b").trim();
    const res = await fetch(url + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "你是一名专业的乒乓球技术教练与运动生物力学分析专家。" },
          { role: "user", content: prompt },
        ],
        stream: false,
        options: { temperature: 0.6 },
      }),
    });
    if (!res.ok) throw new Error("HTTP " + res.status + "（请确认 Ollama 已启动且已 pull 该模型）");
    const data = await res.json();
    const text = data?.message?.content || data?.response || "";
    if (!text) throw new Error("模型未返回内容");
    return text;
  }

  async function callCloud(prompt) {
    let base = ($("aiCloudUrl").value || "").trim().replace(/\/+$/, "");
    const model = ($("aiCloudModel").value || "").trim();
    const key = $("aiCloudKey").value.trim();
    if (!base) throw new Error("请填写云端接口地址");
    if (!model) throw new Error("请填写模型名称");
    if (!key) throw new Error("请填写 API Key");
    const endpoint = /\/chat\/completions$/.test(base) ? base : base + "/chat/completions";
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "你是一名专业的乒乓球技术教练与运动生物力学分析专家。" },
          { role: "user", content: prompt },
        ],
        temperature: 0.6,
      }),
    });
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      throw new Error("HTTP " + res.status + " " + t.slice(0, 120));
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content || "";
    if (!text) throw new Error("模型未返回内容");
    return text;
  }

  // ---- 规则兜底建议 ----
  function ruleBasedAdvice(data) {
    if (!data.length) return "暂无数据。";
    const s = computeStats(data);
    const byBall = groupBy(data, r => r.ballType);
    const upRatio = s.upper / data.length;
    let diag;
    if (upRatio >= 0.6) diag = "整体以「超出上限」为主，说明挥拍/引拍幅度普遍偏大，肘关节过度伸展或外展，需重点收敛动作幅度。";
    else if (upRatio <= 0.4) diag = "整体以「超出下限」为主，说明挥拍幅度不足、引拍不充分，击球点容易离身体过近，需加大动作幅度与转体。";
    else diag = "超上限与超下限基本均衡，说明动作稳定性不足、角度控制波动大，需加强节奏与本体感觉训练。";

    const focus = Object.entries(byBall).map(([ball, rs]) => {
      const p = rs.map(r => num(r.peakAngle)).filter(v => v != null);
      const avgP = avg(p);
      const up = rs.filter(r => r.overType === "upper").length;
      const low = rs.length - up;
      let judge = "";
      if (avgP > 155) judge = "平均峰值偏高（幅度过大）";
      else if (avgP < 95) judge = "平均峰值偏低（幅度不足）";
      else judge = "平均峰值处于合理区间，但仍有波动";
      return { ball, avgP, count: rs.length, up, low, judge };
    }).sort((a, b) => b.count - a.count);

    const lines = [];
    lines.push("### 1. 总体诊断");
    lines.push(diag + `（共 ${data.length} 条记录，平均峰值 ${fmt(s.avgPeak)}°，超上限 ${s.upper} / 超下限 ${s.lower}。）`);
    lines.push("");
    lines.push("### 2. 分球型分析");
    focus.forEach(f => lines.push(`- **${f.ball}**（${f.count} 条）：平均峰值 ${fmt(f.avgP)}°，${f.judge}；超上限 ${f.up} / 超下限 ${f.low}。`));
    lines.push("");
    lines.push("### 3. 重点改进项");
    const top = focus[0];
    if (top) lines.push(`1. 优先处理 **${top.ball}**：其记录最多（${top.count} 条），${top.judge}。`);
    if (s.avgPeak > 155) lines.push("2. 收敛引拍/击球幅度：引拍阶段夹角尽量控制在 100°–160°，击球瞬间控制在 70°–90°。");
    if (s.avgPeak < 95) lines.push("2. 加大动作幅度：加强转腰引拍，使击球瞬间夹角回到 70°–90° 区间。");
    lines.push("");
    lines.push("### 4. 训练建议");
    lines.push("- **徒手挥拍定型**：对镜慢速分解练习，重点体会 100°–160°（引拍）与 70°–90°（击球）两个关键角度，每次 3 组 × 20 次。");
    lines.push("- **阈值反馈练习**：利用装置的上下限报警，做「不触发红灯」的连续挥拍，每次 3 组 × 30 次，逐步稳定在正常区间。");
    lines.push("- **多球定点**：由教练喂固定落点，专注单一球型角度控制，每次 5 组 × 15 球。");
    lines.push("- **录像对照**：结合装置数据与录像逐球复盘，标注超限瞬间的肘部位置。");
    lines.push("");
    lines.push("### 5. 阶段性目标（2–4 周）");
    lines.push(`- 目标球型平均峰值收敛到合理区间（引拍 100°–160°、击球 70°–90°）。`);
    lines.push(`- 超限次数较本期下降 30% 以上。`);
    return lines.join("\n");
  }

  function computeStats(data) {
    const peaks = data.map(r => num(r.peakAngle)).filter(v => v != null);
    const ots = data.map(r => num(r.overTime)).filter(v => v != null);
    const dates = data.map(r => r.date).filter(Boolean).sort();
    return {
      avgPeak: peaks.length ? avg(peaks) : null,
      minPeak: peaks.length ? Math.min(...peaks) : null,
      maxPeak: peaks.length ? Math.max(...peaks) : null,
      avgOverTime: ots.length ? avg(ots) : null,
      upper: data.filter(r => r.overType === "upper").length,
      lower: data.filter(r => r.overType === "lower").length,
      dateFrom: dates[0], dateTo: dates[dates.length - 1],
    };
  }

  function setStatus(el, msg, cls) {
    el.textContent = msg || "";
    el.className = "status" + (cls ? " " + cls : "");
  }

  /* ============================================================
   *  演示数据
   * ============================================================ */
  function loadDemo() {
    const demo = [];
    const balls = [
      { type: "正手拉球（弧圈）", base: 150, up: 165, low: 100, bias: 1 },
      { type: "反手推挡", base: 88, up: 120, low: 70, bias: -1 },
      { type: "正手攻球", base: 118, up: 160, low: 95, bias: 0 },
      { type: "搓球", base: 105, up: 140, low: 90, bias: 0 },
      { type: "发球", base: 78, up: 110, low: 60, bias: -1 },
    ];
    let day = 1;
    // 按天累计的训练时长游标（秒），让「超限时刻」随训练推进递增
    let clockByDay = {};
    for (let i = 0; i < 52; i++) {
      const b = balls[i % balls.length];
      const player = i % 2 === 0 ? "靳盛华" : "李子周";
      day = 1 + Math.floor(i / 4);
      const date = `2026-12-${String(Math.min(day, 18)).padStart(2, "0")}`;
      // 每次训练时长约 6–14 分钟，超限发生在训练中途
      if (clockByDay[date] == null) clockByDay[date] = 0;
      const sessionLen = 360 + Math.round(Math.random() * 480);
      const overTime = +(clockByDay[date] + sessionLen * (0.15 + Math.random() * 0.7)).toFixed(1);
      clockByDay[date] += sessionLen;
      // 两人风格不同：靳盛华幅度偏大（易超上限），李子周幅度偏小（易超下限）
      const bias = player === "靳盛华" ? 6 : -8;
      const jitter = Math.round((Math.random() - 0.5) * 24) + bias;
      let peak = b.base + jitter;
      peak = Math.max(55, Math.min(185, peak));
      const overType = peak > b.up ? "upper" : peak < b.low ? "lower" : (b.bias >= 0 ? "upper" : "lower");
      demo.push({
        id: uid(), date, time: `${String(9 + (i % 3) * 3).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}`,
        player, ballType: b.type, overType,
        peakAngle: peak, upperLimit: b.up, lowerLimit: b.low,
        overTime, count: Math.round(Math.random() * 4) + 1,
        note: ["肘部外展明显", "引拍幅度偏大", "击球点偏近身", "转体不足", ""][Math.floor(Math.random() * 5)],
        createdAt: Date.now() + i,
      });
    }
    records = records.concat(demo);
    save(); refreshAll();
    toast("已加载 " + demo.length + " 条演示数据，去「数据可视化」看看");
  }

  /* ============================================================
   *  渲染辅助
   * ============================================================ */
  function renderMarkdown(md) {
    // 极简 markdown（标题/列表/加粗/代码），输出安全 HTML
    const lines = String(md).replace(/\r/g, "").split("\n");
    let html = "", inList = null;
    const inline = (s) => esc(s)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/`(.+?)`/g, "<code>$1</code>");
    const flush = () => { if (inList) { html += `</${inList}>`; inList = null; } };
    lines.forEach(line => {
      const t = line.trim();
      if (!t) { flush(); return; }
      if (/^#{1,6}\s/.test(t)) { flush(); const lv = Math.min(t.match(/^#+/)[0].length + 2, 5); html += `<h${lv}>${inline(t.replace(/^#+\s*/, ""))}</h${lv}>`; return; }
      if (/^[-*]\s/.test(t)) { if (inList !== "ul") { flush(); html += "<ul>"; inList = "ul"; } html += `<li>${inline(t.replace(/^[-*]\s*/, ""))}</li>`; return; }
      if (/^\d+[.)]\s/.test(t)) { if (inList !== "ol") { flush(); html += "<ol>"; inList = "ol"; } html += `<li>${inline(t.replace(/^\d+[.)]\s*/, ""))}</li>`; return; }
      if (/^\|/.test(t)) { flush(); html += `<div style="font-family:monospace;white-space:pre-wrap;font-size:12px;color:#9fb2cf">${inline(t)}</div>`; return; }
      flush(); html += `<p>${inline(t)}</p>`;
    });
    flush();
    return html;
  }

  function groupBy(arr, keyFn) {
    const o = {};
    arr.forEach(x => { const k = keyFn(x); (o[k] = o[k] || []).push(x); });
    return o;
  }
  function avg(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0; }
  function trunc(s, n) { s = s || ""; return s.length > n ? s.slice(0, n) + "…" : s; }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
  function escAttr(s) { return esc(s); }

  /* ============================================================
   *  初始化
   * ============================================================ */
  function refreshAll() {
    updateSidebar();
    renderRecent();
    refreshFilterOptions();
    if (activeView === "dashboard") renderDashboard();
    if (activeView === "records") renderTable();
  }

  function init() {
    load();
    initForm();
    initDashboardFilters();

    $$(".nav-item").forEach(b => b.addEventListener("click", () => switchView(b.dataset.view)));

    $("btnExportAll").addEventListener("click", exportAll);
    $("btnImport").addEventListener("click", () => $("fileImport").click());
    $("fileImport").addEventListener("change", (e) => { if (e.target.files[0]) importFile(e.target.files[0]); e.target.value = ""; });

    $("searchBox").addEventListener("input", renderTable);
    $("btnSaveEdit").addEventListener("click", saveEdit);
    $("btnCancelEdit").addEventListener("click", closeModal);
    $("editModal").addEventListener("click", (e) => { if (e.target.id === "editModal") closeModal(); });

    // AI
    $("aiMode").addEventListener("change", toggleAiMode);
    $("btnRunAI").addEventListener("click", runAI);

    // 窗口尺寸变化时重绘图表
    let rt;
    window.addEventListener("resize", () => {
      clearTimeout(rt);
      rt = setTimeout(() => { if (activeView === "dashboard") renderDashboard(); }, 150);
    });

    updateSidebar();
    renderRecent();
    refreshFilterOptions();

    // URL 参数：?demo=1 自动载入演示数据（无记录时）；?view=dashboard|records|ai|input|guide 直达页面
    const params = new URLSearchParams(location.search);
    if (params.get("demo") === "1" && !records.length) loadDemo();
    const startView = params.get("view");
    switchView(["input", "dashboard", "records", "ai", "guide"].includes(startView) ? startView : "input");

    // 首次访问且无数据时，提示可加载演示
    if (!records.length && params.get("demo") !== "1") {
      setTimeout(() => toast("提示：无记录时可点「加载演示数据」快速体验", 3200), 600);
    }
  }

  // 暴露给内联 onclick
  window.PPQ = { deleteRecord, editRecord };

  document.addEventListener("DOMContentLoaded", init);
})();
