/* 山河行记 · 后台管理
 * 独立、不公开链接的管理页。管理员用 GitHub Personal Access Token 登录，
 * 令牌只存在浏览器会话中，绝不写入仓库。移动/删除先暂存，再一次性提交到 main。
 */
(function () {
  "use strict";

  const API = "https://api.github.com";
  const DEFAULT_REPO = "bobbylyz/bobbylyz.github.io";
  const K_REPO = "shanhe.admin.repo";
  const K_TOKEN = "shanhe.admin.token";
  const K_REMEMBER = "shanhe.admin.remember";
  const K_ROLLBACK = "shanhe.admin.rollback";

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
  const pad3 = (n) => String(n).padStart(3, "0");

  const st = {
    token: "", repo: DEFAULT_REPO,
    payload: null, byId: new Map(), albumById: new Map(),
    selected: new Set(), ops: [], deletedAssets: new Set(),
    treePaths: new Set(), baseTree: "", parentSha: "",
    albumFilter: "all", query: "", frame: "all", busy: false,
  };

  // ---------- helpers ----------
  function log(msg, cls) {
    const el = $("log");
    const line = document.createElement("div");
    if (cls) line.className = cls;
    line.textContent = `[${new Date().toLocaleTimeString("zh-CN", { hour12: false })}] ${msg}`;
    el.appendChild(line);
    el.parentElement.scrollTop = el.parentElement.scrollHeight;
  }
  function setStatus(msg, cls) {
    const el = $("status");
    el.textContent = msg;
    el.className = "status" + (cls ? " " + cls : "");
  }
  function toBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  function fromBase64(b64) {
    const bin = atob(b64.replace(/\s/g, ""));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  async function api(method, path, body) {
    const res = await fetch(API + path, {
      method,
      headers: {
        "Authorization": "Bearer " + st.token,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try { json = text ? JSON.parse(text) : {}; } catch (e) { json = { message: text }; }
    if (!res.ok) {
      const hint = res.status === 401 ? "令牌无效或已过期"
        : res.status === 403 ? "权限不足或触发 GitHub 频率限制，稍后再试"
        : res.status === 404 ? "找不到仓库或资源（检查仓库名与令牌权限）" : "";
      throw new Error(`${res.status} ${json.message || ""}${hint ? " — " + hint : ""}`);
    }
    return json;
  }

  // ---------- modal ----------
  let modalResolve = null;
  function ask(title, bodyHtml, okText, danger) {
    return new Promise((resolve) => {
      $("confirmTitle").textContent = title;
      $("confirmBody").innerHTML = bodyHtml;
      $("confirmOk").textContent = okText;
      $("confirmOk").className = "btn " + (danger ? "danger" : "primary");
      $("confirmModal").hidden = false;
      modalResolve = resolve;
    });
  }
  function closeModal(value) {
    $("confirmModal").hidden = true;
    const r = modalResolve;
    modalResolve = null;
    if (r) r(value);
  }
  $("confirmCancel").addEventListener("click", () => closeModal(false));
  $("confirmOk").addEventListener("click", () => {
    const sel = $("modalTarget");
    closeModal(sel ? sel.value : true);
  });
  $("confirmModal").addEventListener("click", (e) => {
    if (e.target === $("confirmModal")) closeModal(false);
  });

  // ---------- data model ----------
  function makeTitle(filename, dateStr, ratio, albumName) {
    let label;
    if (albumName && albumName !== "未分类") label = albumName;
    else if (dateStr) label = dateStr.replace(/-/g, ".");
    else {
      let stem = filename.replace(/\.(jpg|jpeg|png|webp)$/i, "");
      stem = stem.replace(/(-拷贝|拷贝|-编辑|编辑|-\d+|_\d+)+/g, "");
      stem = stem.replace(/_/g, " ").replace(/^[\s\-·]+|[\s\-·]+$/g, "");
      label = stem.slice(0, 28) || "珍藏影像";
    }
    if (ratio >= 2.1) return label + " · 宽幅全景";
    if (filename.indexOf("Pano") >= 0) return label + " · 全景长卷";
    if (dateStr && albumName === "未分类") return dateStr.replace(/-/g, ".") + " · 光影瞬间";
    return label || "珍藏影像";
  }
  function coverScore(p) {
    let s = 0;
    if (p.ratio >= 1.25 && p.ratio <= 2.2) s += 30;
    else if (p.ratio >= 1.05 && p.ratio < 1.25) s += 12;
    if (p.filename.indexOf("Pano") >= 0) s += 8;
    if (p.date) s += 4;
    return s + Math.min(p.width * p.height / 1e7, 5);
  }
  function sortPhotos(list) {
    return list.slice().sort((a, b) => {
      const da = a.date || "9999", db = b.date || "9999";
      return da.localeCompare(db) || String(a.filename).localeCompare(String(b.filename));
    });
  }

  function refreshStats() {
    const p = st.payload;
    p.count = p.photos.length;
    p.albumCount = p.albums.length;
    const dates = p.photos.map((x) => x.date).filter(Boolean).sort();
    p.dateRange = dates.length ? `${dates[0].slice(0, 4)} — ${dates[dates.length - 1].slice(0, 4)}` : "";
    p.allYears = [...new Set(p.photos.map((x) => x.year).filter(Boolean))].sort();
    p.years = [...new Set(p.albums.map((a) => a.year).filter(Boolean))].sort();
    if (!p.photos.some((x) => x.id === p.heroId)) {
      const hero = p.photos.find((x) => x.frame === "panorama") || p.photos[0];
      p.heroId = hero ? hero.id : 0;
    }
  }
  function recomputeAlbum(a) {
    const ps = a.photoIds.map((id) => st.byId.get(id)).filter(Boolean);
    if (!ps.length) return false;
    const sorted = sortPhotos(ps);
    a.photoIds = sorted.map((x) => x.id);
    a.count = sorted.length;
    let cover = sorted[0];
    sorted.forEach((x) => { if (coverScore(x) > coverScore(cover)) cover = x; });
    a.cover = cover.thumb;
    a.coverLarge = cover.large;
    a.coverW = cover.thumbW;
    a.coverH = cover.thumbH;
    return true;
  }
  function cleanupAlbums() {
    st.payload.albums = st.payload.albums.filter((a) => recomputeAlbum(a));
    st.albumById = new Map(st.payload.albums.map((a) => [a.id, a]));
    refreshStats();
  }

  function movePhoto(id, targetId) {
    const p = st.byId.get(id);
    const from = st.albumById.get(p && p.album);
    const to = st.albumById.get(targetId);
    if (!p || !from || !to || from.id === to.id) return false;
    from.photoIds = from.photoIds.filter((x) => x !== id);
    p.album = to.id;
    p.albumName = to.name;
    p.source = `${to.dir}/${p.filename}`;
    p.title = makeTitle(p.filename, p.date, p.ratio, to.name);
    to.photoIds.push(id);
    cleanupAlbums();
    st.ops.push({ type: "move", id, filename: p.filename, from: from.name, to: to.name });
    log(`暂存移动：${p.filename}  ${from.name} → ${to.name}`);
    return true;
  }
  function deletePhoto(id) {
    const p = st.byId.get(id);
    if (!p) return false;
    st.payload.photos = st.payload.photos.filter((x) => x.id !== id);
    st.byId.delete(id);
    const a = st.albumById.get(p.album);
    if (a) a.photoIds = a.photoIds.filter((x) => x !== id);
    st.deletedAssets.add(p.thumb);
    st.deletedAssets.add(p.large);
    cleanupAlbums();
    st.selected.delete(id);
    st.ops.push({ type: "delete", id, filename: p.filename, from: p.albumName });
    log(`暂存删除：${p.filename}（连同 ${p.thumb}、${p.large}）`);
    return true;
  }

  // ---------- render ----------
  function visibleAlbums() {
    const q = $("albumSearch").value.trim().toLowerCase();
    return st.payload.albums.filter((a) => {
      if (!q) return true;
      return `${a.name} ${a.dir} ${a.date}`.toLowerCase().includes(q);
    });
  }
  function renderAlbums() {
    const el = $("albumList");
    el.innerHTML = "";
    const all = document.createElement("button");
    all.type = "button";
    all.className = "album-item" + (st.albumFilter === "all" ? " active" : "");
    all.innerHTML = `<span class="a-name">全部目录</span><span class="a-count">${st.payload.photos.length}</span>`;
    all.addEventListener("click", () => { st.albumFilter = "all"; renderAlbums(); renderGrid(); });
    el.appendChild(all);
    visibleAlbums().forEach((a) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "album-item" + (st.albumFilter === a.id ? " active" : "");
      b.innerHTML = `<span class="a-name">${esc(a.name)}</span><span class="a-count">${a.count}</span>`;
      b.title = esc(a.dir);
      b.addEventListener("click", () => { st.albumFilter = a.id; renderAlbums(); renderGrid(); });
      el.appendChild(b);
    });
    $("albumTotal").textContent = `${st.payload.albums.length} 个目录`;
  }
  function renderTargetAlbum() {
    const sel = $("targetAlbum");
    const prev = sel.value;
    sel.innerHTML = '<option value="">选择目标目录…</option>' +
      st.payload.albums.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} (${a.count})</option>`).join("");
    if (prev && st.albumById.has(prev)) sel.value = prev;
  }
  function stagedMap() {
    const m = new Map();
    st.ops.forEach((o) => m.set(o.id, o));
    return m;
  }
  function visiblePhotos() {
    const q = st.query.trim().toLowerCase();
    return st.payload.photos.filter((p) => {
      if (st.albumFilter !== "all" && p.album !== st.albumFilter) return false;
      if (st.frame !== "all" && p.frame !== st.frame) return false;
      if (q) {
        const hay = `${p.filename} ${p.title} ${p.date} ${p.albumName} ${p.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => {
      const da = a.date || "", db = b.date || "";
      if (da !== db) return da ? (db ? db.localeCompare(da) : -1) : 1;
      return a.id - b.id;
    });
  }
  function renderGrid() {
    const list = visiblePhotos();
    const grid = $("photoGrid");
    grid.innerHTML = "";
    const staged = stagedMap();
    const frameLabel = { panorama: "宽幅全景", standard: "标准画幅", portrait: "竖幅", square: "方幅" };
    const frag = document.createDocumentFragment();
    list.forEach((p) => {
      const op = staged.get(p.id);
      const card = document.createElement("div");
      card.className = "photo-card" + (st.selected.has(p.id) ? " selected" : "");
      card.innerHTML = `
        <div class="ph-img">
          <img src="${esc(p.thumb)}" alt="" loading="lazy" decoding="async" />
          <span class="ph-check">✓</span>
          <span class="ph-id">#${pad3(p.id)}</span>
          ${op && op.type === "move" ? `<span class="badge-move">→ ${esc(op.to)}</span>` : ""}
          ${op && op.type === "delete" ? '<span class="badge-del">待删除</span>' : ""}
        </div>
        <div class="ph-body">
          <span class="ph-name">${esc(p.filename)}</span>
          <span class="ph-album">${esc(p.albumName)}</span>
          <span class="ph-meta">${esc(p.date || "未标注")} · ${esc(frameLabel[p.frame] || "影像")}</span>
        </div>
        <div class="ph-ops">
          <button type="button" data-act="move" data-id="${p.id}">移动</button>
          <button type="button" class="del" data-act="del" data-id="${p.id}">删除</button>
        </div>`;
      card.addEventListener("click", () => {
        if (st.selected.has(p.id)) st.selected.delete(p.id); else st.selected.add(p.id);
        renderGrid();
      });
      card.querySelectorAll("button[data-act]").forEach((btn) => {
        btn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const id = Number(btn.dataset.id);
          if (btn.dataset.act === "move") await moveSingle(id);
          else await deleteSingle(id);
        });
      });
      frag.appendChild(card);
    });
    grid.appendChild(frag);
    $("gridEmpty").hidden = list.length > 0;
    $("photoCount").textContent = `${list.length} / ${st.payload.photos.length} 幅 · 已选 ${st.selected.size}`;
    $("moveBtn").disabled = st.selected.size === 0;
    $("deleteBtn").disabled = st.selected.size === 0;
  }
  function updatePending() {
    const n = st.ops.length;
    const moves = st.ops.filter((o) => o.type === "move").length;
    const dels = n - moves;
    $("pendingBar").hidden = n === 0;
    $("pendingText").textContent = n
      ? `已暂存 ${n} 项变更（移动 ${moves} · 删除 ${dels}），尚未提交到网站；提交后 GitHub Pages 约 1 分钟内生效`
      : "";
    setStatus(n ? `有 ${n} 项待提交` : "已连接 · 数据已同步", n ? "busy" : "");
  }
  function renderAll() {
    renderAlbums();
    renderTargetAlbum();
    renderGrid();
    updatePending();
    $("repoLabel").textContent = st.repo;
  }

  // ---------- operations ----------
  async function moveSingle(id) {
    const p = st.byId.get(id);
    if (!p) return;
    const opts = st.payload.albums
      .filter((a) => a.id !== p.album)
      .map((a) => `<option value="${esc(a.id)}">${esc(a.name)} · ${esc(a.dir)}</option>`).join("");
    const target = await ask("移动照片到目录",
      `<p style="margin:0 0 12px">${esc(p.filename)}<br><span style="color:var(--faint)">当前：${esc(p.albumName)}</span></p>
       <select id="modalTarget" style="width:100%;background:#0b0b0b;border:1px solid var(--line);padding:9px 11px">
         <option value="">选择目标目录…</option>${opts}
       </select>
       <p style="font-size:11px;color:var(--faint);margin:10px 0 0;line-height:1.7">将同步更新照片归属、标题、原始路径与两个目录的封面/数量，资源文件不变。</p>`,
      "确认移动", false);
    if (!target) return;
    if (movePhoto(id, target)) { renderAll(); }
  }
  async function deleteSingle(id) {
    const p = st.byId.get(id);
    if (!p) return;
    const ok = await ask("删除照片",
      `确定从网站删除 <strong>${esc(p.filename)}</strong> 吗？<br><br>
       将同时删除 <code>${esc(p.thumb)}</code> 与 <code>${esc(p.large)}</code>，
       并从数据文件中移除记录；原始照片（本地 pic/ 目录）不受影响。`,
      "确认删除", true);
    if (ok && deletePhoto(id)) renderAll();
  }

  async function moveSelected() {
    if (st.busy) return;
    const target = $("targetAlbum").value;
    if (!target) { log("请先在「移动到目录」中选择目标目录", "err"); return; }
    const ids = [...st.selected];
    let n = 0;
    ids.forEach((id) => { if (movePhoto(id, target)) n++; });
    st.selected.clear();
    log(`已批量暂存 ${n} 张照片的移动`);
    renderAll();
  }
  async function deleteSelected() {
    if (st.busy) return;
    const ids = [...st.selected];
    if (!ids.length) return;
    const ok = await ask("批量删除",
      `确定删除选中的 <strong>${ids.length}</strong> 张照片吗？缩略图与大图会一并删除，原始照片不受影响。`,
      "确认删除", true);
    if (!ok) return;
    let n = 0;
    ids.forEach((id) => { if (deletePhoto(id)) n++; });
    log(`已批量暂存 ${n} 张照片的删除`);
    renderAll();
  }

  // ---------- GitHub write ----------
  async function commitChanges() {
    if (st.busy || !st.ops.length) return;
    st.busy = true;
    setStatus("正在提交…", "busy");
    $("commitBtn").disabled = true;
    try {
      // 重新取一次 ref，避免与本地 push 冲突
      const ref = await api("GET", `/repos/${st.repo}/git/ref/heads/main`);
      const parent = ref.object.sha;
      const commit = await api("GET", `/repos/${st.repo}/git/commits/${parent}`);
      const baseTree = commit.tree.sha;
      const tree = await api("GET", `/repos/${st.repo}/git/trees/${baseTree}?recursive=1`);
      if (tree.truncated) throw new Error("仓库树被截断，无法安全删除资源文件");
      const paths = new Set(tree.tree.filter((e) => e.type === "blob").map((e) => e.path));
      const deletable = [...st.deletedAssets].filter((p) => paths.has(p));

      // 仓库内数据文件为 CRLF，保持一致可让提交只显示真实改动
      const jsonText = JSON.stringify(st.payload, null, 2).replace(/\n/g, "\r\n");
      const jsText = "window.PORTFOLIO_DATA = " + jsonText + ";\r\n";
      const bJson = await api("POST", `/repos/${st.repo}/git/blobs`,
        { content: toBase64(jsonText), encoding: "base64" });
      const bJs = await api("POST", `/repos/${st.repo}/git/blobs`,
        { content: toBase64(jsText), encoding: "base64" });

      const entries = [
        { path: "data/photos.json", mode: "100644", type: "blob", sha: bJson.sha },
        { path: "data/photos.js", mode: "100644", type: "blob", sha: bJs.sha },
      ];
      deletable.forEach((p) => entries.push({ path: p, sha: null }));

      const newTree = await api("POST", `/repos/${st.repo}/git/trees`,
        { base_tree: baseTree, tree: entries });
      const moves = st.ops.filter((o) => o.type === "move").length;
      const dels = st.ops.length - moves;
      const c = await api("POST", `/repos/${st.repo}/git/commits`, {
        message: `Admin: move ${moves}, delete ${dels}, ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
        tree: newTree.sha,
        parents: [parent],
      });
      await api("PATCH", `/repos/${st.repo}/git/refs/heads/main`, { sha: c.sha, force: false });
      localStorage.setItem(K_ROLLBACK, JSON.stringify({ repo: st.repo, sha: parent, commit: c.sha, at: Date.now() }));
      log(`提交成功 ${c.sha.slice(0, 10)}：更新 2 个数据文件，删除 ${deletable.length} 个资源文件`, "ok");
      await loadRemote();
      renderAll();
      log("线上数据已同步；若需回退可用「回滚上次提交」", "ok");
    } catch (e) {
      log("提交失败：" + e.message, "err");
      setStatus("提交失败", "error");
      alert("提交失败：" + e.message);
    } finally {
      st.busy = false;
      $("commitBtn").disabled = false;
    }
  }

  async function rollback() {
    if (st.busy) return;
    const info = JSON.parse(localStorage.getItem(K_ROLLBACK) || "null");
    if (!info || info.repo !== st.repo) { log("没有可用的回滚记录", "err"); return; }
    const ok = await ask("回滚上一次提交",
      `把 main 分支强制回退到提交 <code>${esc(info.sha.slice(0, 10))}</code>，撤销后台最近一次提交的全部变更。此操作不影响本地 pic/ 原始照片。`,
      "确认回滚", true);
    if (!ok) return;
    st.busy = true;
    setStatus("正在回滚…", "busy");
    try {
      await api("PATCH", `/repos/${st.repo}/git/refs/heads/main`, { sha: info.sha, force: true });
      localStorage.removeItem(K_ROLLBACK);
      await loadRemote();
      renderAll();
      log("回滚完成，已恢复到 " + info.sha.slice(0, 10), "ok");
    } catch (e) {
      log("回滚失败：" + e.message, "err");
      setStatus("回滚失败", "error");
    } finally { st.busy = false; }
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(st.payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "photos.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    log("已导出当前数据 photos.json（可用于同步本地 site/data/）", "ok");
  }

  // ---------- remote ----------
  async function loadRemote() {
    const [content, ref] = await Promise.all([
      api("GET", `/repos/${st.repo}/contents/data/photos.json?ref=main`),
      api("GET", `/repos/${st.repo}/git/ref/heads/main`),
    ]);
    let payload;
    try { payload = JSON.parse(fromBase64(content.content)); }
    catch (e) { throw new Error("data/photos.json 解析失败：" + e.message); }
    if (!payload || !Array.isArray(payload.photos) || !Array.isArray(payload.albums)) {
      throw new Error("data/photos.json 结构不符合预期");
    }
    st.payload = payload;
    st.byId = new Map(payload.photos.map((p) => [p.id, p]));
    st.albumById = new Map(payload.albums.map((a) => [a.id, a]));
    st.parentSha = ref.object.sha;
    const commit = await api("GET", `/repos/${st.repo}/git/commits/${st.parentSha}`);
    st.baseTree = commit.tree.sha;
    const tree = await api("GET", `/repos/${st.repo}/git/trees/${st.baseTree}?recursive=1`);
    st.treePaths = new Set(tree.tree.filter((e) => e.type === "blob").map((e) => e.path));
    st.ops = [];
    st.deletedAssets.clear();
    st.selected.clear();
  }

  async function connect(repo, token, remember) {
    st.repo = repo.trim();
    st.token = token.trim();
    $("gateError").hidden = true;
    $("connectBtn").disabled = true;
    $("connectBtn").textContent = "连接中…";
    try {
      const info = await api("GET", `/repos/${st.repo}`);
      if (!info.permissions || !(info.permissions.push || info.permissions.admin)) {
        throw new Error("该令牌对仓库没有写入权限，需具备 Contents: Read and write");
      }
      await loadRemote();
      sessionStorage.setItem(K_TOKEN, st.token);
      if (remember) localStorage.setItem(K_TOKEN, st.token);
      else localStorage.removeItem(K_TOKEN);
      localStorage.setItem(K_REPO, st.repo);
      $("gate").hidden = true;
      $("admin").hidden = false;
      renderAll();
      log(`已连接 ${st.repo} · ${st.payload.albums.length} 个目录 / ${st.payload.photos.length} 幅影像`, "ok");
    } catch (e) {
      $("gateError").textContent = e.message;
      $("gateError").hidden = false;
    } finally {
      $("connectBtn").disabled = false;
      $("connectBtn").textContent = "进入后台";
    }
  }

  function logout() {
    sessionStorage.removeItem(K_TOKEN);
    localStorage.removeItem(K_TOKEN);
    st.token = "";
    $("admin").hidden = true;
    $("gate").hidden = false;
    $("tokenInput").value = "";
  }

  // ---------- events ----------
  $("gateForm").addEventListener("submit", (e) => {
    e.preventDefault();
    connect($("repoInput").value, $("tokenInput").value, $("rememberToken").checked);
  });
  $("albumSearch").addEventListener("input", renderAlbums);
  $("photoSearch").addEventListener("input", (e) => { st.query = e.target.value; renderGrid(); });
  $("frameSelect").addEventListener("change", (e) => { st.frame = e.target.value; renderGrid(); });
  $("targetAlbum").addEventListener("change", () => {});
  $("moveBtn").addEventListener("click", moveSelected);
  $("deleteBtn").addEventListener("click", deleteSelected);
  $("selectAllBtn").addEventListener("click", () => {
    visiblePhotos().forEach((p) => st.selected.add(p.id));
    renderGrid();
  });
  $("clearSelBtn").addEventListener("click", () => { st.selected.clear(); renderGrid(); });
  $("commitBtn").addEventListener("click", commitChanges);
  $("discardBtn").addEventListener("click", async () => {
    if (st.busy) return;
    try { await loadRemote(); renderAll(); log("已撤销全部暂存变更，重新拉取线上数据"); }
    catch (e) { log("刷新失败：" + e.message, "err"); }
  });
  $("exportBtn").addEventListener("click", exportData);
  $("rollbackBtn").addEventListener("click", rollback);
  $("logoutBtn").addEventListener("click", logout);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("confirmModal").hidden) closeModal(false);
  });

  // ---------- boot ----------
  const savedRepo = localStorage.getItem(K_REPO);
  if (savedRepo) $("repoInput").value = savedRepo;
  const savedToken = sessionStorage.getItem(K_TOKEN) || localStorage.getItem(K_TOKEN);
  if (savedToken) {
    $("tokenInput").value = savedToken;
    $("rememberToken").checked = !!localStorage.getItem(K_TOKEN);
    connect($("repoInput").value, savedToken, $("rememberToken").checked);
  }
})();
