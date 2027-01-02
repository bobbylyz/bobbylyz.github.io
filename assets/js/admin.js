/* 山河行记 · 后台管理
 * 独立、不公开链接的管理页。管理员用 GitHub Personal Access Token 登录，
 * 令牌只存在浏览器会话中，绝不写入仓库。
 * 支持：照片 / 视频双类别管理；新建目录、目录改名、删除目录、上传图片或新增视频条目、
 * 移动、删除；所有操作先暂存，再一次性提交到 main（Git Data API）。
 */
(function () {
  "use strict";

  const API = "https://api.github.com";
  const DEFAULT_REPO = "bobbylyz/bobbylyz.github.io";
  const K_REPO = "shanhe.admin.repo";
  const K_TOKEN = "shanhe.admin.token";
  const K_REMEMBER = "shanhe.admin.remember";
  const K_ROLLBACK = "shanhe.admin.rollback";

  const THUMB_W = 640;
  const LARGE_W = 1600;
  const THUMB_QUALITY = 0.78;
  const LARGE_QUALITY = 0.80;
  const MAX_UPLOAD_BATCH = 20;
  const MAX_FILE_MB = 25;
  const IMAGE_RE = /\.(jpe?g|png|webp|gif|bmp|avif)$/i;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
  const pad3 = (n) => String(n).padStart(3, "0");

  const KINDS = {
    photo: {
      key: "photo", label: "照片", unit: "幅", itemKey: "photos", idsKey: "photoIds",
      json: "data/photos.json", js: "data/photos.js", jsVar: "window.PORTFOLIO_DATA",
      albumIdRe: /^a(\d+)$/, albumPrefix: "a",
      thumbDir: "assets/thumbs/", largeDir: "assets/large/",
    },
    video: {
      key: "video", label: "视频", unit: "张封面", itemKey: "items", idsKey: "itemIds",
      json: "data/video-catalog.json", js: "data/video-catalog.js", jsVar: "window.PORTFOLIO_VIDEO_CATALOG",
      albumIdRe: /^v(\d+)$/, albumPrefix: "v",
      thumbDir: "assets/video-thumbs/", largeDir: "assets/video-thumbs/",
    },
  };
  function emptySlot() {
    return {
      payload: null, byId: new Map(), albumById: new Map(),
      selected: new Set(), ops: [], deletedAssets: new Set(),
      newAssets: new Map(),        // 资源路径 -> base64（提交时创建 blob）
      assetPreview: new Map(),     // 资源路径 -> blob URL（暂存期间本地预览）
      keepEmptyAlbums: new Set(),  // 新建但尚无条目的目录，cleanupAlbums 不清除
      treePaths: new Set(), baseTree: "", parentSha: "",
      albumFilter: "all", query: "", frame: "all",
    };
  }
  const st = {
    token: "", repo: DEFAULT_REPO,
    kind: "photo",
    slots: { photo: emptySlot(), video: emptySlot() },
    busy: false,
  };
  // 以当前类别的槽位代理原有字段，保持各操作函数写法不变
  [
    "payload", "byId", "albumById", "selected", "ops", "deletedAssets",
    "newAssets", "assetPreview", "keepEmptyAlbums", "treePaths",
    "baseTree", "parentSha", "albumFilter", "query", "frame",
  ].forEach((key) => {
    Object.defineProperty(st, key, {
      get: () => st.slots[st.kind][key],
      set: (v) => { st.slots[st.kind][key] = v; },
    });
  });
  const K = () => KINDS[st.kind];
  const itemList = () => st.payload[K().itemKey];
  let uploadQueue = [];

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
  function arrayBufferToBase64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  function fromBase64(str) {
    const bin = atob(String(str).replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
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
      const details = Array.isArray(json.errors) && json.errors.length
        ? " (" + json.errors.map((e) => e.message || String(e)).join("; ") + ")" : "";
      throw new Error(`${res.status} ${json.message || ""}${details}${hint ? " — " + hint : ""}`);
    }
    return json;
  }
  function looksLikePayload(text) {
    try {
      const o = JSON.parse(text);
      return !!(o && Array.isArray(o.albums) && (Array.isArray(o.photos) || Array.isArray(o.items)));
    } catch (e) { return false; }
  }
  // 取回任意大小的数据文件：优先 raw 媒体类型，异常时回退 contents API + base64 解码
  async function fetchRawText(path) {
    const url = `${API}/repos/${st.repo}/contents/${path}?ref=main`;
    const baseHeaders = {
      "Authorization": "Bearer " + st.token,
      "X-GitHub-Api-Version": "2022-11-28",
    };
    const raw = await fetch(url, { headers: { ...baseHeaders, "Accept": "application/vnd.github.raw" } });
    const rawText = await raw.text();
    if (raw.ok && looksLikePayload(rawText)) return rawText;

    // 回退：+json 对 ≤1MB 文件返回 base64 content，避免 raw 响应被代理/重定向改写
    const res = await fetch(url, { headers: { ...baseHeaders, "Accept": "application/vnd.github+json" } });
    const body = await res.text();
    let j = {};
    try { j = body ? JSON.parse(body) : {}; } catch (e) { /* ignore */ }
    if (!res.ok) throw new Error(`${res.status} ${j.message || ""}（raw=${raw.status}）`);
    if (j && j.encoding === "base64" && typeof j.content === "string") return fromBase64(j.content);
    if (looksLikePayload(body)) return body;

    const hint = (rawText || body || "").replace(/\s+/g, " ").slice(0, 140);
    throw new Error(`读取 ${path} 失败（raw=${raw.status}, json=${res.status}）：${hint || "空响应"}`);
  }

  // ---------- modal ----------
  let modalResolve = null;
  let modalCollect = null;
  function ask(title, bodyHtml, okText, danger, collect) {
    return new Promise((resolve) => {
      $("confirmTitle").textContent = title;
      $("confirmBody").innerHTML = bodyHtml;
      $("confirmOk").textContent = okText;
      $("confirmOk").className = "btn " + (danger ? "danger" : "primary");
      $("modalError").hidden = true;
      $("modalError").textContent = "";
      $("confirmModal").hidden = false;
      modalCollect = typeof collect === "function" ? collect : null;
      modalResolve = resolve;
    });
  }
  function closeModal(value) {
    $("confirmModal").hidden = true;
    modalCollect = null;
    const r = modalResolve;
    modalResolve = null;
    if (r) r(value);
  }
  $("confirmCancel").addEventListener("click", () => closeModal(false));
  $("confirmOk").addEventListener("click", () => {
    let value = true;
    if (modalCollect) value = modalCollect();
    else { const sel = $("modalTarget"); value = sel ? sel.value : true; }
    // collect 返回 false/undefined 表示校验未过，保持弹窗
    if (value === false || value === undefined) return;
    closeModal(value);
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
    if ((p.filename || p.title || "").indexOf("Pano") >= 0) s += 8;
    if (p.date) s += 4;
    return s + Math.min((p.width || p.thumbW || 0) * (p.height || p.thumbH || 0) / 1e7, 5);
  }
  function sortPhotos(list) {
    return list.slice().sort((a, b) => {
      const da = a.date || "9999", db = b.date || "9999";
      const na = a.filename || a.title || "", nb = b.filename || b.title || "";
      return da.localeCompare(db) || String(na).localeCompare(String(nb));
    });
  }
  function normalizeDate(y, mo, d) {
    if (!(Number(mo) >= 1 && Number(mo) <= 12 && Number(d) >= 1 && Number(d) <= 31)) return "";
    return `${y}-${mo}-${d}`;
  }
  function parseDateFromFile(filename) {
    let m = /(20\d{6})/.exec(filename);
    if (m) {
      const s = m[1];
      const date = normalizeDate(s.slice(0, 4), s.slice(4, 6), s.slice(6, 8));
      if (date) return { date, year: s.slice(0, 4), month: s.slice(0, 6) };
    }
    m = /(20\d{2})[-_.](\d{2})[-_.](\d{2})/.exec(filename);
    if (m) {
      const date = normalizeDate(m[1], m[2], m[3]);
      if (date) return { date, year: m[1], month: m[1] + m[2] };
    }
    return null;
  }
  function frameOf(filename, ratio) {
    if (/Pano/i.test(filename) || ratio >= 2.0 || /全景/.test(filename)) return "panorama";
    if (ratio < 0.90) return "portrait";
    if (ratio < 1.15) return "square";
    return "standard";
  }

  function refreshStats() {
    const p = st.payload;
    const items = itemList();
    p.count = items.length;
    p.albumCount = p.albums.length;
    const dates = items.map((x) => x.date).filter(Boolean).sort();
    p.dateRange = dates.length ? `${dates[0].slice(0, 4)} — ${dates[dates.length - 1].slice(0, 4)}` : "";
    p.years = [...new Set(p.albums.map((a) => a.year).filter(Boolean))].sort();
    if (st.kind === "photo") {
      p.allYears = [...new Set(items.map((x) => x.year).filter(Boolean))].sort();
      if (!items.some((x) => x.id === p.heroId)) {
        const hero = items.find((x) => x.frame === "panorama") || items[0];
        p.heroId = hero ? hero.id : 0;
      }
    } else {
      p.thumbFileCount = items.length;
    }
  }
  function recomputeAlbum(a) {
    const idsKey = K().idsKey;
    const ps = (a[idsKey] || []).map((id) => st.byId.get(id)).filter(Boolean);
    if (!ps.length) {
      if (st.keepEmptyAlbums.has(a.id)) {
        a[idsKey] = []; a.count = 0;
        if (a.thumbCount !== undefined) a.thumbCount = 0;
        a.cover = ""; a.coverLarge = ""; a.coverW = 0; a.coverH = 0;
      }
      return false;
    }
    const sorted = sortPhotos(ps);
    a[idsKey] = sorted.map((x) => x.id);
    a.count = sorted.length;
    if (a.thumbCount !== undefined) a.thumbCount = sorted.length;
    let cover = sorted[0];
    sorted.forEach((x) => { if (coverScore(x) > coverScore(cover)) cover = x; });
    a.cover = cover.thumb;
    a.coverLarge = cover.large || cover.thumb;
    a.coverW = cover.thumbW;
    a.coverH = cover.thumbH;
    return true;
  }
  function cleanupAlbums() {
    st.payload.albums = st.payload.albums.filter((a) => recomputeAlbum(a) || st.keepEmptyAlbums.has(a.id));
    st.albumById = new Map(st.payload.albums.map((a) => [a.id, a]));
    refreshStats();
  }
  function opCounts() {
    const c = { createAlbum: 0, add: 0, move: 0, delete: 0, renameAlbum: 0, deleteAlbum: 0 };
    st.ops.forEach((o) => { if (c[o.type] !== undefined) c[o.type]++; });
    return c;
  }

  // ---------- 新建目录 ----------
  function nextAlbumId() {
    let max = 0;
    st.payload.albums.forEach((a) => {
      const m = K().albumIdRe.exec(a.id);
      if (m) max = Math.max(max, Number(m[1]));
    });
    return K().albumPrefix + pad3(max + 1);
  }
  // 与 build_assets.py 一致：有日期的新目录按日期倒序插入，无日期排最后
  function insertAlbumSorted(a) {
    const arr = st.payload.albums;
    let pos = arr.length;
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      const ka = a.date || "", kb = b.date || "";
      if (!ka) { pos = arr.length; break; }
      if (!kb) { pos = i; break; }
      if (ka > kb || (ka === kb && String(a.dir) > String(b.dir))) { pos = i; break; }
    }
    arr.splice(pos, 0, a);
  }
  function createAlbum(name, dateStr, endDateStr) {
    const id = nextAlbumId();
    const dir = dirFromFields(name, dateStr, endDateStr);
    const a = {
      id, dir, name,
      date: dateStr || "", endDate: endDateStr || dateStr || "",
      year: dateStr ? dateStr.slice(0, 4) : "",
      month: dateStr ? dateStr.slice(0, 7) : "",
      count: 0,
      cover: "", coverLarge: "", coverW: 0, coverH: 0,
      [K().idsKey]: [],
    };
    if (st.kind === "video") {
      Object.assign(a, {
        catalog: dir, catalogNames: [dir], thumbCount: 0,
        coverSources: [], files: [], urls: [],
        url: "", sourceUrl: "", directUrl: "", awemeId: "",
        index: st.payload.albums.length + 1,
      });
    }
    insertAlbumSorted(a);
    st.albumById.set(id, a);
    st.keepEmptyAlbums.add(id);
    refreshStats();
    st.ops.push({ type: "createAlbum", id, name, dir });
    log(`暂存新建${K().label}目录：${esc(name)}${dateStr ? "（" + dateStr + (endDateStr && endDateStr !== dateStr ? " ~ " + endDateStr : "") + "）" : ""} · ${dir} · ${id}`);
    return a;
  }
  function removeNewAlbum(id) {
    const a = st.albumById.get(id);
    if (!a || !st.keepEmptyAlbums.has(id) || a.count) return;
    st.payload.albums = st.payload.albums.filter((x) => x.id !== id);
    st.albumById.delete(id);
    st.keepEmptyAlbums.delete(id);
    st.ops = st.ops.filter((o) => !(o.type === "createAlbum" && o.id === id));
    if (st.albumFilter === id) st.albumFilter = "all";
    refreshStats();
    renderAll();
    log(`已撤销新建空目录：${a.name}`);
  }
  function dirFromFields(name, dateStr, endDateStr) {
    const compact = dateStr ? dateStr.replace(/-/g, "") : "";
    const endCompact = st.kind === "video" && endDateStr && endDateStr !== dateStr
      ? "-" + endDateStr.slice(5, 7) + endDateStr.slice(8, 10) : "";
    return (compact + endCompact) ? `${compact + endCompact} ${name}` : name;
  }
  async function newAlbumDialog() {
    const isVideo = st.kind === "video";
    const info = await ask("新建目录",
      `<label class="modal-field"><span>目录名称</span>
         <input type="text" id="modalName" placeholder="如：白云山夜爬" spellcheck="false" /></label>
       <label class="modal-field"><span>拍摄日期（可选）</span>
         <input type="date" id="modalDate" /></label>
       ${isVideo ? '<label class="modal-field"><span>结束日期（可选，用于生成 YYYYMMDD-MMDD 前缀）</span><input type="date" id="modalEndDate" /></label>' : ""}
       <p class="modal-note">目录名即网站上的显示名。${isVideo
        ? '填写日期后按 <code>YYYYMMDD-MMDD 名称</code>（有结束日期）或 <code>YYYYMMDD 名称</code> 生成目录并归入对应年份；新建后可直接添加视频条目。'
        : '填写日期后按 <code>YYYYMMDD 名称</code> 生成目录并归入对应年份；不填日期则排在「未分类」之后。新建后可直接把图片上传到此目录。'}</p>`,
      "创建目录", false, () => {
        const name = $("modalName").value.trim().replace(/\s+/g, " ");
        const date = $("modalDate").value;
        const endDate = isVideo ? $("modalEndDate").value : date;
        const err = $("modalError");
        const fail = (m) => { err.textContent = m; err.hidden = false; return false; };
        if (!name) return fail("请填写目录名称");
        if (/[\\/:*?"<>|]/.test(name)) return fail('目录名称不能包含 \\ / : * ? " < > |');
        if (date && endDate && endDate < date) return fail("结束日期不能早于拍摄日期");
        const dir = dirFromFields(name, date, endDate);
        if (st.payload.albums.some((a) => a.name === name || a.dir === dir)) return fail("同名目录已存在");
        return { name, date, endDate };
      });
    if (!info || info === true) return;
    createAlbum(info.name, info.date, info.endDate);
    renderAll();
  }

  // ---------- 目录改名 / 删除目录 ----------
  function renameAlbum(id, name, dateStr, endDateStr) {
    const a = st.albumById.get(id);
    if (!a) return false;
    const oldName = a.name, oldDir = a.dir;
    const dir = dirFromFields(name, dateStr, endDateStr);
    a.name = name;
    a.dir = dir;
    a.date = dateStr || "";
    a.endDate = endDateStr || dateStr || "";
    a.year = dateStr ? dateStr.slice(0, 4) : "";
    a.month = dateStr ? dateStr.slice(0, 7) : "";
    if (st.kind === "video") {
      a.catalog = dir;
      a.catalogNames = [dir];
    }

    // 同步目录内条目的归属名称、原始路径与标题（资源文件不变）
    (a[K().idsKey] || []).forEach((pid) => {
      const p = st.byId.get(pid);
      if (!p) return;
      p.albumName = name;
      const base = p.thumbSources && p.thumbSources[0]
        ? p.thumbSources[0].split("/").pop()
        : (p.filename || p.thumb.split("/").pop());
      p.source = `${dir}/${base}`;
      if (st.kind === "photo") p.title = makeTitle(p.filename, p.date, p.ratio, name);
      else if (p.title === oldName) p.title = name;
    });
    st.ops.forEach((o) => {
      if (o.to === oldName) o.to = name;
      if (o.type === "move" && o.from === oldName) o.from = name;
    });

    // 按日期重新排序
    st.payload.albums = st.payload.albums.filter((x) => x.id !== id);
    insertAlbumSorted(a);

    // 未提交的目录只更新创建记录，避免重复计数
    const createOp = st.ops.find((o) => o.type === "createAlbum" && o.id === id);
    if (createOp) {
      createOp.name = name;
      createOp.dir = dir;
    } else {
      const renOp = st.ops.find((o) => o.type === "renameAlbum" && o.id === id);
      if (renOp) { renOp.name = name; renOp.dir = dir; }
      else st.ops.push({ type: "renameAlbum", id, oldName, oldDir, name, dir });
    }
    refreshStats();
    log(`暂存目录改名：${esc(oldName)} → ${esc(name)}${oldDir !== dir ? "（" + esc(dir) + "）" : ""} · 同步 ${a.count} ${K().unit}`);
    return true;
  }
  async function renameAlbumDialog(id) {
    const a = st.albumById.get(id);
    if (!a) return;
    const isVideo = st.kind === "video";
    const info = await ask("目录改名",
      `<label class="modal-field"><span>目录名称</span>
         <input type="text" id="modalName" value="${esc(a.name)}" spellcheck="false" /></label>
       <label class="modal-field"><span>拍摄日期（可选，决定目录前缀与年份）</span>
         <input type="date" id="modalDate" value="${esc(a.date || "")}" /></label>
       ${isVideo ? '<label class="modal-field"><span>结束日期（可选，用于生成 YYYYMMDD-MMDD 前缀）</span><input type="date" id="modalEndDate" value="' + esc(a.date === a.endDate ? "" : (a.endDate || "")) + '" /></label>' : ""}
       <p class="modal-note">同步更新该目录内 ${a.count} ${K().unit}的归属名称、原始路径与标题，资源文件不变。填写日期后按 <code>${isVideo ? "YYYYMMDD-MMDD 名称 / YYYYMMDD 名称" : "YYYYMMDD 名称"}</code> 生成目录并重新按日期排序。</p>`,
      "保存改名", false, () => {
        const name = $("modalName").value.trim().replace(/\s+/g, " ");
        const date = $("modalDate").value;
        const endDate = isVideo ? $("modalEndDate").value : date;
        const err = $("modalError");
        const fail = (m) => { err.textContent = m; err.hidden = false; return false; };
        if (!name) return fail("请填写目录名称");
        if (/[\\/:*?"<>|]/.test(name)) return fail('目录名称不能包含 \\ / : * ? " < > |');
        if (date && endDate && endDate < date) return fail("结束日期不能早于拍摄日期");
        const dir = dirFromFields(name, date, endDate);
        if (st.payload.albums.some((x) => x.id !== id && (x.name === name || x.dir === dir))) return fail("同名目录已存在");
        if (name === a.name && date === (a.date || "") && endDate === (a.date === a.endDate ? "" : (a.endDate || ""))) return fail("名称与日期均未改变");
        return { name, date, endDate };
      });
    if (!info || info === true) return;
    renameAlbum(id, info.name, info.date, info.endDate);
    renderAll();
  }

  function deleteAlbum(id) {
    const a = st.albumById.get(id);
    if (!a) return false;
    if (st.keepEmptyAlbums.has(id) && !a.count) return removeNewAlbum(id);

    const name = a.name, dir = a.dir;
    const ids = (a[K().idsKey] || []).slice();
    let committed = 0, staged = 0;
    ids.forEach((pid) => {
      const p = st.byId.get(pid);
      if (!p) return;
      st.payload[K().itemKey] = st.payload[K().itemKey].filter((x) => x.id !== pid);
      st.byId.delete(pid);
      st.selected.delete(pid);
      const assetPaths = st.kind === "video" ? [p.thumb] : [p.thumb, p.large];
      const addOp = st.ops.find((o) => o.type === "add" && o.id === pid);
      if (addOp) {
        // 尚未提交的暂存上传：直接撤销，不产生删除请求
        assetPaths.forEach((path) => {
          st.newAssets.delete(path);
          const url = st.assetPreview.get(path);
          if (url) URL.revokeObjectURL(url);
          st.assetPreview.delete(path);
          st.deletedAssets.delete(path);
        });
        staged++;
      } else {
        assetPaths.forEach((path) => st.deletedAssets.add(path));
        committed++;
      }
      st.ops = st.ops.filter((o) => !(o.id === pid && (o.type === "add" || o.type === "move" || o.type === "delete")));
    });

    // 清理该目录及其已删除影像的暂存记录，合并为一条删除目录变更
    st.ops = st.ops.filter((o) => !(
      (o.type === "delete" && o.album === id) ||
      (o.type === "createAlbum" || o.type === "renameAlbum" || o.type === "deleteAlbum") && o.id === id
    ));
    st.ops.push({ type: "deleteAlbum", id, name, dir, photoCount: ids.length });

    st.payload.albums = st.payload.albums.filter((x) => x.id !== id);
    st.albumById.delete(id);
    st.keepEmptyAlbums.delete(id);
    if (st.albumFilter === id) st.albumFilter = "all";
    refreshStats();
    log(`暂存删除目录：${esc(name)}（${ids.length} ${K().unit}：${committed} 项待删资源，${staged} 项暂存上传已撤销）`);
    return true;
  }
  async function deleteAlbumDialog(id) {
    const a = st.albumById.get(id);
    if (!a) return;
    if (st.keepEmptyAlbums.has(id) && !a.count) { removeNewAlbum(id); return; }
    const ok = await ask("删除目录",
      `<p style="margin:0 0 12px">确定删除目录 <strong>${esc(a.name)}</strong>（<code>${esc(a.dir)}</code>）吗？</p>
       <p style="margin:0 0 12px;color:var(--danger)">该目录下 ${a.count} ${st.kind === "video" ? "张封面" : "幅影像"}将一并删除，提交时移除对应的${st.kind === "video" ? "封面缩略图" : "缩略图与大图"}文件。</p>
       <p class="modal-note">尚未提交的暂存上传会被直接撤销；提交后可用「回滚上次提交」恢复。此操作不影响本地原始素材。</p>`,
      "确认删除目录", true);
    if (!ok) return;
    deleteAlbum(id);
    renderAll();
  }

  // ---------- 上传图片 ----------
  function clearStagedAssets() {
    st.assetPreview.forEach((url) => URL.revokeObjectURL(url));
    st.assetPreview.clear();
    st.newAssets.clear();
    st.keepEmptyAlbums.clear();
    uploadQueue = [];
  }
  function nextPhotoId() {
    let max = 0;
    itemList().forEach((p) => { if (Number(p.id) > max) max = Number(p.id); });
    let id = max + 1;
    const k = K();
    const stemOf = (i) => (k.key === "video" ? "v" + pad3(i) : pad3(i));
    const taken = (i) => {
      const stem = stemOf(i);
      return st.treePaths.has(`${k.thumbDir}${stem}.jpg`)
        || st.treePaths.has(`${k.largeDir}${stem}.jpg`)
        || st.newAssets.has(`${k.thumbDir}${stem}.jpg`);
    };
    while (taken(id)) id++;
    return id;
  }
  function parseDouyinUrl(raw) {
    const url = (raw || "").trim();
    if (!url) return null;
    const m = /modal_id=(\d+)/.exec(url) || /\/video\/(\d+)/.exec(url) || /aweme_id=(\d+)/.exec(url);
    const awemeId = m ? m[1] : "";
    return {
      url, sourceUrl: url,
      directUrl: awemeId ? `https://www.douyin.com/video/${awemeId}` : url,
      awemeId,
    };
  }
  async function decodeImage(file) {
    if (window.createImageBitmap) {
      try {
        const bm = await createImageBitmap(file, { imageOrientation: "from-image" });
        return { source: bm, width: bm.width, height: bm.height, close: () => bm.close && bm.close() };
      } catch (e) { /* 落到 <img> 解码 */ }
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try { await img.decode(); }
    catch (e) { URL.revokeObjectURL(url); throw new Error("无法解码该图片"); }
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  }
  async function renderVersion(source, width, height, maxW, quality) {
    const scale = Math.min(1, maxW / width);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (!blob) throw new Error("图片编码失败");
    return { blob, w, h };
  }
  async function processVideoUpload(file, albumId, opts) {
    const dec = await decodeImage(file);
    try {
      if (!dec.width || !dec.height) throw new Error("图片尺寸无效");
      const ratio = Math.round(dec.width / dec.height * 1000) / 1000;
      const thumb = await renderVersion(dec.source, dec.width, dec.height, THUMB_W, THUMB_QUALITY);
      const id = nextPhotoId();
      const stem = "v" + pad3(id);
      const thumbPath = `assets/video-thumbs/${stem}.jpg`;
      st.newAssets.set(thumbPath, arrayBufferToBase64(await thumb.blob.arrayBuffer()));
      st.assetPreview.set(thumbPath, URL.createObjectURL(thumb.blob));

      const album = st.albumById.get(albumId);
      const date = (opts && opts.date) || album.date || "";
      const title = (opts && opts.title) || album.name;
      const link = parseDouyinUrl(opts && opts.url);
      const source = `${album.dir}/${file.name}`;
      const item = {
        id, title, date,
        year: date ? date.slice(0, 4) : "",
        month: date ? date.slice(0, 7) : "",
        thumb: thumbPath, thumbW: thumb.w, thumbH: thumb.h,
        ratio, frame: frameOf(file.name, ratio),
        album: album.id, albumName: album.name,
        source, thumbSources: [source],
        video: "", clipCount: 0, files: [],
      };
      if (link) {
        Object.assign(item, link, {
          urls: [{ row: 0, name: album.catalog || album.dir, url: link.url, directUrl: link.directUrl, awemeId: link.awemeId }],
        });
      } else {
        Object.assign(item, { url: "", sourceUrl: "", directUrl: "", awemeId: "", urls: [] });
      }
      st.payload.items.push(item);
      st.byId.set(id, item);
      album.itemIds.push(id);
      cleanupAlbums();
      st.ops.push({ type: "add", id, filename: file.name, to: album.name, thumb: thumbPath });
      log(`暂存新增视频条目：${esc(title)} → ${album.name}（${stem}.jpg · 封面 ${thumb.w}×${thumb.h}）`);
      return item;
    } finally { dec.close(); }
  }
  async function processUpload(file, albumId, opts) {
    if (st.kind === "video") return processVideoUpload(file, albumId, opts);
    const dec = await decodeImage(file);
    try {
      if (!dec.width || !dec.height) throw new Error("图片尺寸无效");
      const ratio = Math.round(dec.width / dec.height * 1000) / 1000;
      const thumb = await renderVersion(dec.source, dec.width, dec.height, THUMB_W, THUMB_QUALITY);
      const large = await renderVersion(dec.source, dec.width, dec.height, LARGE_W, LARGE_QUALITY);
      const id = nextPhotoId();
      const stem = pad3(id);
      const thumbPath = `assets/thumbs/${stem}.jpg`;
      const largePath = `assets/large/${stem}.jpg`;
      st.newAssets.set(thumbPath, arrayBufferToBase64(await thumb.blob.arrayBuffer()));
      st.newAssets.set(largePath, arrayBufferToBase64(await large.blob.arrayBuffer()));
      st.assetPreview.set(thumbPath, URL.createObjectURL(thumb.blob));
      st.assetPreview.set(largePath, URL.createObjectURL(large.blob));

      const album = st.albumById.get(albumId);
      const dt = parseDateFromFile(file.name);
      let date = "", year = "", month = "";
      if (dt) { date = dt.date; year = dt.year; month = dt.month; }
      else if (album.date && album.name !== "未分类") {
        date = album.date; year = album.date.slice(0, 4); month = album.date.slice(0, 7).replace("-", "");
      }
      const p = {
        id,
        title: makeTitle(file.name, date, ratio, album.name),
        date, year, month,
        frame: frameOf(file.name, ratio),
        ratio,
        thumb: thumbPath,
        large: largePath,
        thumbW: thumb.w,
        thumbH: thumb.h,
        width: dec.width,
        height: dec.height,
        filename: file.name,
        source: `${album.dir}/${file.name}`,
        album: album.id,
        albumName: album.name,
      };
      st.payload.photos.push(p);
      st.byId.set(id, p);
      album.photoIds.push(id);
      cleanupAlbums();
      st.ops.push({ type: "add", id, filename: file.name, to: album.name, thumb: thumbPath, large: largePath });
      log(`暂存上传：${file.name} → ${album.name}（#${stem} · ${thumb.w}×${thumb.h} / ${large.w}×${large.h}）`);
      return p;
    } finally { dec.close(); }
  }
  function addUploadFiles(fileList) {
    const files = [...(fileList || [])];
    files.forEach((f) => {
      if (!IMAGE_RE.test(f.name) && !(f.type && f.type.startsWith("image/"))) {
        log(`跳过非图片文件：${f.name}`, "err"); return;
      }
      if (f.size > MAX_FILE_MB * 1024 * 1024) {
        log(`跳过过大文件（>${MAX_FILE_MB}MB）：${f.name}`, "err"); return;
      }
      if (uploadQueue.length >= MAX_UPLOAD_BATCH) {
        log(`单次最多暂存 ${MAX_UPLOAD_BATCH} 张，请分批上传`, "err"); return;
      }
      if (uploadQueue.some((x) => x.name === f.name && x.size === f.size)) return;
      uploadQueue.push(f);
    });
    renderUploadQueue();
  }
  function renderUploadQueue() {
    const el = $("uploadList");
    el.innerHTML = "";
    if (!uploadQueue.length) {
      el.innerHTML = `<div class="up-item"><span class="up-name" style="color:var(--faint)">${st.kind === "video" ? "尚未选择封面图" : "尚未选择图片"}</span></div>`;
      return;
    }
    uploadQueue.forEach((f, i) => {
      const row = document.createElement("div");
      row.className = "up-item";
      row.dataset.idx = i;
      row.innerHTML = `<span class="up-name">${esc(f.name)}</span>
        <span class="up-size">${(f.size / 1024 / 1024).toFixed(2)} MB</span>
        <button type="button" class="up-x" title="移除">×</button>`;
      row.querySelector(".up-x").addEventListener("click", () => {
        uploadQueue.splice(i, 1); renderUploadQueue();
      });
      el.appendChild(row);
    });
  }
  function openUploadModal() {
    if (st.busy) return;
    const isVideo = st.kind === "video";
    uploadQueue = [];
    renderUploadQueue();
    const sel = $("uploadAlbum");
    sel.innerHTML = st.payload.albums
      .map((a) => `<option value="${esc(a.id)}">${esc(a.name)} (${a.count})</option>`).join("");
    const defId = isVideo ? "v001" : "a001";
    let def = (st.albumFilter !== "all" && st.albumById.has(st.albumFilter)) ? st.albumFilter : "";
    if (!def) def = st.albumById.has(defId) ? defId : (st.payload.albums[0] ? st.payload.albums[0].id : "");
    if (def) sel.value = def;
    $("uploadModalTitle").textContent = isVideo ? "新增视频条目" : "上传图片";
    $("uploadDropText").textContent = isVideo
      ? "点击选择封面图，或把图片拖到这里（JPG / PNG / WebP 等）"
      : "点击选择图片，或把图片拖到这里（JPG / PNG / WebP 等）";
    $("uploadHint").innerHTML = isVideo
      ? "浏览器把封面压缩为 640px JPEG 写入 <code>assets/video-thumbs/vNNN.jpg</code>，并补齐标题、日期与抖音链接；不上传 mp4，线上播放仍走外链。先暂存，点「提交到网站」后生效；单张不超过 25 MB，单次最多 20 张。"
      : "浏览器自动生成 640px 缩略图与 1600px 大图，按现有编号写入 <code>assets/thumbs/</code> 与 <code>assets/large/</code>，并补齐画幅、日期、目录归属等字段。先暂存，点「提交到网站」后上传到仓库；单张不超过 25 MB，单次最多 20 张。";
    $("videoFields").hidden = !isVideo;
    $("videoTitle").value = "";
    $("videoDate").value = "";
    $("videoUrl").value = "";
    $("uploadOk").textContent = isVideo ? "暂存条目" : "暂存上传";
    $("uploadOk").disabled = false;
    $("uploadCancel").disabled = false;
    $("uploadModal").hidden = false;
  }
  function closeUploadModal() {
    $("uploadModal").hidden = true;
    uploadQueue = [];
  }
  async function doUpload() {
    const isVideo = st.kind === "video";
    const okLabel = isVideo ? "暂存条目" : "暂存上传";
    if (st.busy || !uploadQueue.length) { log("请先选择要" + (isVideo ? "添加的封面图" : "上传的图片"), "err"); return; }
    const album = st.albumById.get($("uploadAlbum").value);
    if (!album) { log("请选择目标目录", "err"); return; }
    const opts = isVideo ? {
      title: $("videoTitle").value.trim(),
      date: $("videoDate").value,
      url: $("videoUrl").value.trim(),
    } : null;
    const files = uploadQueue.slice();
    st.busy = true;
    $("uploadOk").disabled = true;
    $("uploadCancel").disabled = true;
    let ok = 0;
    for (let i = 0; i < files.length; i++) {
      $("uploadOk").textContent = `处理中 ${i + 1}/${files.length}…`;
      setStatus(`正在处理${isVideo ? "封面" : "图片"} ${i + 1}/${files.length}`, "busy");
      const row = $("uploadList").querySelector(`.up-item[data-idx="${i}"]`);
      try {
        await processUpload(files[i], album.id, i === 0 ? opts : (opts ? { ...opts, title: "" } : null));
        ok++;
        if (row) row.classList.add("done");
      } catch (e) {
        log(`跳过 ${files[i].name}：${e.message}`, "err");
        if (row) row.classList.add("fail");
      }
    }
    st.busy = false;
    $("uploadOk").disabled = false;
    $("uploadOk").textContent = okLabel;
    $("uploadCancel").disabled = false;
    closeUploadModal();
    log(`已暂存 ${ok}/${files.length} ${isVideo ? "张封面条目" : "张图片"}到「${album.name}」，点「提交到网站」后生效`, ok ? "ok" : "err");
    renderAll();
  }

  function itemLabel(p) {
    return st.kind === "video" ? (p.title || p.thumb) : p.filename;
  }
  function movePhoto(id, targetId) {
    const p = st.byId.get(id);
    const from = st.albumById.get(p && p.album);
    const to = st.albumById.get(targetId);
    if (!p || !from || !to || from.id === to.id) return false;
    const idsKey = K().idsKey;
    from[idsKey] = from[idsKey].filter((x) => x !== id);
    p.album = to.id;
    p.albumName = to.name;
    const base = st.kind === "video"
      ? (p.thumbSources && p.thumbSources[0] ? p.thumbSources[0].split("/").pop() : p.thumb.split("/").pop())
      : p.filename;
    p.source = `${to.dir}/${base}`;
    if (st.kind === "photo") p.title = makeTitle(p.filename, p.date, p.ratio, to.name);
    else if (p.title === from.name) p.title = to.name;
    to[idsKey].push(id);
    cleanupAlbums();
    const label = itemLabel(p);
    const addOp = st.ops.find((o) => o.type === "add" && o.id === id);
    if (addOp) addOp.to = to.name;
    else st.ops.push({ type: "move", id, filename: label, from: from.name, to: to.name });
    log(`暂存移动：${label}  ${from.name} → ${to.name}`);
    return true;
  }
  function deletePhoto(id) {
    const p = st.byId.get(id);
    if (!p) return false;
    const label = itemLabel(p);
    const assetPaths = st.kind === "video" ? [p.thumb] : [p.thumb, p.large];
    st.payload[K().itemKey] = st.payload[K().itemKey].filter((x) => x.id !== id);
    st.byId.delete(id);
    const a = st.albumById.get(p.album);
    if (a) a[K().idsKey] = a[K().idsKey].filter((x) => x !== id);
    const addOp = st.ops.find((o) => o.type === "add" && o.id === id);
    if (addOp) {
      // 尚未提交的新条目：直接撤销，不产生删除请求
      assetPaths.forEach((path) => {
        st.newAssets.delete(path);
        const url = st.assetPreview.get(path);
        if (url) URL.revokeObjectURL(url);
        st.assetPreview.delete(path);
      });
      st.ops = st.ops.filter((o) => o !== addOp);
      assetPaths.forEach((path) => st.deletedAssets.delete(path));
      log(`已撤销暂存上传：${label}`);
    } else {
      assetPaths.forEach((path) => st.deletedAssets.add(path));
      st.ops.push({ type: "delete", id, filename: label, from: p.albumName, album: p.album });
      log(`暂存删除：${label}（连同 ${assetPaths.join("、")}）`);
    }
    cleanupAlbums();
    st.selected.delete(id);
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
    all.innerHTML = `<span class="a-name">全部目录</span><span class="a-count">${itemList().length}</span>`;
    all.addEventListener("click", () => { st.albumFilter = "all"; renderAlbums(); renderGrid(); });
    el.appendChild(all);
    visibleAlbums().forEach((a) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "album-item" + (st.albumFilter === a.id ? " active" : "");
      b.innerHTML = `<span class="a-name">${esc(a.name)}</span><span class="a-count">${a.count}</span>`;
      b.title = esc(a.dir);
      b.addEventListener("click", () => { st.albumFilter = a.id; renderAlbums(); renderGrid(); });
      const ops = document.createElement("span");
      ops.className = "a-ops";
      const edit = document.createElement("span");
      edit.className = "a-edit";
      edit.textContent = "✎";
      edit.title = "目录改名";
      edit.addEventListener("click", (e) => { e.stopPropagation(); renameAlbumDialog(a.id); });
      const del = document.createElement("span");
      del.className = "a-del";
      del.textContent = "×";
      del.title = st.keepEmptyAlbums.has(a.id) && !a.count ? "撤销新建此空目录" : "删除目录";
      del.addEventListener("click", (e) => { e.stopPropagation(); deleteAlbumDialog(a.id); });
      ops.appendChild(edit);
      ops.appendChild(del);
      b.appendChild(ops);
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
    return itemList().filter((p) => {
      if (st.albumFilter !== "all" && p.album !== st.albumFilter) return false;
      if (st.frame !== "all" && p.frame !== st.frame) return false;
      if (q) {
        const hay = `${p.filename || ""} ${p.title || ""} ${p.date || ""} ${p.albumName || ""} ${p.id}`.toLowerCase();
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
    const isVideo = st.kind === "video";
    const grid = $("photoGrid");
    grid.innerHTML = "";
    const staged = stagedMap();
    const frameLabel = { panorama: "宽幅全景", standard: "标准画幅", portrait: "竖幅", square: "方幅" };
    const frag = document.createDocumentFragment();
    list.forEach((p) => {
      const op = staged.get(p.id);
      const src = st.assetPreview.get(p.thumb) || p.thumb;
      const card = document.createElement("div");
      card.className = "photo-card" + (st.selected.has(p.id) ? " selected" : "");
      card.innerHTML = `
        <div class="ph-img">
          <img src="${esc(src)}" alt="" loading="lazy" decoding="async" />
          <span class="ph-check">✓</span>
          <span class="ph-id">#${isVideo ? "v" + pad3(p.id) : pad3(p.id)}</span>
          ${op && op.type === "add" ? `<span class="badge-add">${isVideo ? "待添加" : "待上传"}</span>` : ""}
          ${op && op.type === "move" ? `<span class="badge-move">→ ${esc(op.to)}</span>` : ""}
          ${op && op.type === "delete" ? '<span class="badge-del">待删除</span>' : ""}
        </div>
        <div class="ph-body">
          <span class="ph-name">${esc(isVideo ? (p.title || p.albumName) : p.filename)}</span>
          <span class="ph-album">${esc(p.albumName)}</span>
          <span class="ph-meta">${esc(p.date || "未标注")} · ${isVideo ? (p.directUrl ? "抖音 ↗" : "封面") : esc(frameLabel[p.frame] || "影像")}</span>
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
    $("gridEmpty").textContent = `没有匹配的${isVideo ? "视频条目" : "照片"}。`;
    $("photoCount").textContent = `${list.length} / ${itemList().length} ${K().unit} · 已选 ${st.selected.size}`;
    $("moveBtn").disabled = st.selected.size === 0;
    $("deleteBtn").disabled = st.selected.size === 0;
  }
  function updatePending() {
    const n = st.ops.length;
    const c = opCounts();
    $("pendingBar").hidden = n === 0;
    $("pendingText").textContent = n
      ? `已暂存 ${n} 项变更（新建 ${c.createAlbum} · 上传 ${c.add} · 移动 ${c.move} · 删除 ${c.delete} · 改名 ${c.renameAlbum} · 删目录 ${c.deleteAlbum}），尚未提交到网站；提交后 GitHub Pages 约 1 分钟内生效`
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
    const isVideo = st.kind === "video";
    const label = itemLabel(p);
    const opts = st.payload.albums
      .filter((a) => a.id !== p.album)
      .map((a) => `<option value="${esc(a.id)}">${esc(a.name)} · ${esc(a.dir)}</option>`).join("");
    const target = await ask(`移动${isVideo ? "视频条目" : "照片"}到目录`,
      `<p style="margin:0 0 12px">${esc(label)}<br><span style="color:var(--faint)">当前：${esc(p.albumName)}</span></p>
       <select id="modalTarget" style="width:100%;background:#0b0b0b;border:1px solid var(--line);padding:9px 11px">
         <option value="">选择目标目录…</option>${opts}
       </select>
       <p style="font-size:11px;color:var(--faint);margin:10px 0 0;line-height:1.7">将同步更新${isVideo ? "条目" : "照片"}归属、标题、原始路径与两个目录的封面/数量，资源文件不变。</p>`,
      "确认移动", false);
    if (!target) return;
    if (movePhoto(id, target)) { renderAll(); }
  }
  async function deleteSingle(id) {
    const p = st.byId.get(id);
    if (!p) return;
    const isVideo = st.kind === "video";
    const label = itemLabel(p);
    const assets = isVideo ? [p.thumb] : [p.thumb, p.large];
    const stagedAdd = st.ops.some((o) => o.type === "add" && o.id === id);
    const ok = await ask(stagedAdd ? "撤销暂存上传" : (isVideo ? "删除视频条目" : "删除照片"),
      stagedAdd
        ? `确定撤销 <strong>${esc(label)}</strong> 的暂存上传吗？已从待上传列表中移除，不会写入仓库。`
        : `确定从网站删除 <strong>${esc(label)}</strong> 吗？<br><br>
           将同时删除 ${assets.map((x) => `<code>${esc(x)}</code>`).join(" 与 ")}，
           并从数据文件中移除记录；${isVideo ? "本地原始素材" : "原始照片（本地 pic/ 目录）"}不受影响。`,
      stagedAdd ? "确认撤销" : "确认删除", true);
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
    log(`已批量暂存 ${n} ${K().unit}的移动`);
    renderAll();
  }
  async function deleteSelected() {
    if (st.busy) return;
    const isVideo = st.kind === "video";
    const ids = [...st.selected];
    if (!ids.length) return;
    const ok = await ask("批量删除",
      `确定删除选中的 <strong>${ids.length}</strong> ${K().unit}吗？${isVideo ? "封面缩略图" : "缩略图与大图"}会一并删除，原始素材不受影响。未提交的暂存上传将被直接撤销。`,
      "确认删除", true);
    if (!ok) return;
    let n = 0;
    ids.forEach((id) => { if (deletePhoto(id)) n++; });
    log(`已批量暂存 ${n} ${K().unit}的删除`);
    renderAll();
  }

  // ---------- GitHub write ----------
  // 每次提交都轮换 index.html 中的 ?v= 版本号，主动失效 GitHub Pages CDN 与浏览器对
  // data/photos.js 的 600s 缓存；否则后台删图后访客仍会加载含已删图片的旧数据，出现裂图。
  async function bumpIndexHtml(tree) {
    const entry = tree.tree.find((e) => e.path === "index.html" && e.type === "blob");
    if (!entry) throw new Error("仓库中缺少 index.html，无法更新缓存版本号");
    const blob = await api("GET", `/repos/${st.repo}/git/blobs/${entry.sha}`);
    const html = fromBase64(blob.content);
    const version = "v=" + Date.now();
    const bumped = html.replace(/([?&])v=[^"'&<>\s]+/g, (_m, sep) => sep + version);
    if (bumped === html) throw new Error("index.html 未找到 ?v= 版本号，无法刷新缓存");
    const text = html.includes("\r\n")
      ? bumped.replace(/\r?\n/g, "\r\n")
      : bumped.replace(/\r\n/g, "\n");
    const created = await api("POST", `/repos/${st.repo}/git/blobs`,
      { content: toBase64(text), encoding: "base64" });
    return { path: "index.html", mode: "100644", type: "blob", sha: created.sha, version };
  }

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
      if (tree.truncated) throw new Error("仓库树被截断，无法安全提交资源文件");
      const paths = new Set(tree.tree.filter((e) => e.type === "blob").map((e) => e.path));
      const newPaths = [...st.newAssets.keys()];
      const deletable = [...st.deletedAssets].filter((p) => paths.has(p) && !st.newAssets.has(p));
      const c = opCounts();

      // 顺序创建图片资源 blob，避免触发 GitHub secondary rate limit
      const entries = [];
      // 同步更新资源版本号，确保本次删除/上传立刻对所有访客生效，不再被 CDN 旧数据覆盖
      const indexEntry = await bumpIndexHtml(tree);
      entries.push(indexEntry);
      for (let i = 0; i < newPaths.length; i++) {
        const path = newPaths[i];
        setStatus(`正在上传资源 ${i + 1}/${newPaths.length}`, "busy");
        const blob = await api("POST", `/repos/${st.repo}/git/blobs`,
          { content: st.newAssets.get(path), encoding: "base64" });
        entries.push({ path, mode: "100644", type: "blob", sha: blob.sha });
      }
      log(`已创建 ${newPaths.length} 个图片资源 blob`);

      // 仓库内数据文件为 CRLF，保持一致可让提交只显示真实改动
      const k = K();
      const jsonText = JSON.stringify(st.payload, null, 2).replace(/\n/g, "\r\n");
      const jsText = `${k.jsVar} = ` + jsonText + ";\r\n";
      const bJson = await api("POST", `/repos/${st.repo}/git/blobs`,
        { content: toBase64(jsonText), encoding: "base64" });
      const bJs = await api("POST", `/repos/${st.repo}/git/blobs`,
        { content: toBase64(jsText), encoding: "base64" });
      entries.push(
        { path: k.json, mode: "100644", type: "blob", sha: bJson.sha },
        { path: k.js, mode: "100644", type: "blob", sha: bJs.sha },
      );
      // GitHub 创建 tree 删除条目时同样要求合法的 mode / type
      deletable.forEach((p) => entries.push({ path: p, mode: "100644", type: "blob", sha: null }));

      const newTree = await api("POST", `/repos/${st.repo}/git/trees`,
        { base_tree: baseTree, tree: entries });
      const cm = await api("POST", `/repos/${st.repo}/git/commits`, {
        message: `${st.kind === "video" ? "Admin [video]: " : "Admin: "}add ${c.add}, new ${c.createAlbum} dirs, move ${c.move}, delete ${c.delete}, rename ${c.renameAlbum}, delDirs ${c.deleteAlbum}, ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
        tree: newTree.sha,
        parents: [parent],
      });
      await api("PATCH", `/repos/${st.repo}/git/refs/heads/main`, { sha: cm.sha, force: false });
      localStorage.setItem(K_ROLLBACK, JSON.stringify({ repo: st.repo, sha: parent, commit: cm.sha, at: Date.now() }));
      log(`提交成功 ${cm.sha.slice(0, 10)}：更新 2 个数据文件与 index.html（${indexEntry.version}），上传 ${newPaths.length} / 删除 ${deletable.length} 个资源文件`, "ok");
      clearStagedAssets();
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
      `把 main 分支强制回退到提交 <code>${esc(info.sha.slice(0, 10))}</code>，撤销后台最近一次提交的全部变更。此操作不影响本地原始素材。`,
      "确认回滚", true);
    if (!ok) return;
    st.busy = true;
    setStatus("正在回滚…", "busy");
    try {
      // 回滚同样要轮换资源版本号，否则 CDN 仍可能缓存回滚前的数据
      const targetCommit = await api("GET", `/repos/${st.repo}/git/commits/${info.sha}`);
      const targetTree = await api("GET", `/repos/${st.repo}/git/trees/${targetCommit.tree.sha}?recursive=1`);
      const indexEntry = await bumpIndexHtml(targetTree);
      const rbTree = await api("POST", `/repos/${st.repo}/git/trees`,
        { base_tree: targetCommit.tree.sha, tree: [indexEntry] });
      const rbCommit = await api("POST", `/repos/${st.repo}/git/commits`, {
        message: `Admin: rollback to ${info.sha.slice(0, 10)}, bump ${indexEntry.version}`,
        tree: rbTree.sha,
        parents: [info.sha],
      });
      await api("PATCH", `/repos/${st.repo}/git/refs/heads/main`, { sha: rbCommit.sha, force: true });
      localStorage.removeItem(K_ROLLBACK);
      clearStagedAssets();
      await loadRemote();
      renderAll();
      log("回滚完成，已恢复到 " + info.sha.slice(0, 10) + ` 并刷新缓存版本 (${indexEntry.version})`, "ok");
    } catch (e) {
      log("回滚失败：" + e.message, "err");
      setStatus("回滚失败", "error");
    } finally { st.busy = false; }
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(st.payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = st.kind === "video" ? "video-catalog.json" : "photos.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    log(`已导出当前数据 ${a.download}（可用于同步本地 site/data/）`, "ok");
  }

  // ---------- remote ----------
  async function loadRemote() {
    const ref = await api("GET", `/repos/${st.repo}/git/ref/heads/main`);
    const parentSha = ref.object.sha;
    const commit = await api("GET", `/repos/${st.repo}/git/commits/${parentSha}`);
    const baseTree = commit.tree.sha;
    const [tree, photoText, videoText] = await Promise.all([
      api("GET", `/repos/${st.repo}/git/trees/${baseTree}?recursive=1`),
      fetchRawText("data/photos.json"),
      fetchRawText("data/video-catalog.json"),
    ]);
    const treePaths = new Set(tree.tree.filter((e) => e.type === "blob").map((e) => e.path));
    [["photo", photoText], ["video", videoText]].forEach(([kind, text]) => {
      const k = KINDS[kind];
      let payload;
      try { payload = JSON.parse(text); }
      catch (e) { throw new Error(`${k.json} 解析失败：` + e.message); }
      if (!payload || !Array.isArray(payload[k.itemKey]) || !Array.isArray(payload.albums)) {
        const keys = payload && typeof payload === "object" ? Object.keys(payload).slice(0, 8).join(", ") : String(payload).slice(0, 80);
        throw new Error(`${k.json} 结构不符合预期（实际顶层字段：${keys || "空"}；仓库：${st.repo}）`);
      }
      const slot = st.slots[kind];
      slot.payload = payload;
      slot.byId = new Map(payload[k.itemKey].map((p) => [p.id, p]));
      slot.albumById = new Map(payload.albums.map((a) => [a.id, a]));
      slot.parentSha = parentSha;
      slot.baseTree = baseTree;
      slot.treePaths = treePaths;
      slot.ops = [];
      slot.deletedAssets.clear();
      slot.selected.clear();
      slot.keepEmptyAlbums.clear();
      slot.assetPreview.forEach((url) => URL.revokeObjectURL(url));
      slot.assetPreview.clear();
      slot.newAssets.clear();
    });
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
      const ph = st.slots.photo.payload, vd = st.slots.video.payload;
      log(`已连接 ${st.repo} · 照片 ${ph.albums.length} 目录 / ${ph.photos.length} 幅，视频 ${vd.albums.length} 目录 / ${vd.items.length} 张封面`, "ok");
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

  function setKind(kind) {
    if (st.busy || !KINDS[kind] || kind === st.kind) return;
    if (st.ops.length) {
      alert("当前类别还有未提交的暂存变更，请先「提交到网站」或「撤销暂存」后再切换类别。");
      return;
    }
    st.kind = kind;
    const slot = st.slots[kind];
    slot.frame = "all";
    slot.query = "";
    $("photoSearch").value = "";
    $("frameSelect").value = "all";
    $("frameSelect").hidden = kind === "video";
    $("photoSearch").placeholder = kind === "video" ? "搜索标题 / 日期 / 目录…" : "搜索文件名 / 标题 / 日期…";
    $("uploadBtn").textContent = kind === "video" ? "新增视频条目" : "上传图片";
    $("newAlbumBtn").title = kind === "video" ? "新建视频目录" : "新建照片目录";
    document.querySelectorAll("#kindTabs .kind-tab").forEach((b) => {
      b.classList.toggle("active", b.dataset.kind === kind);
    });
    renderAll();
    log(`已切换到${K().label}管理`);
  }

  // ---------- events ----------
  document.querySelectorAll("#kindTabs .kind-tab").forEach((b) => {
    b.addEventListener("click", () => setKind(b.dataset.kind));
  });
  $("gateForm").addEventListener("submit", (e) => {
    e.preventDefault();
    connect($("repoInput").value, $("tokenInput").value, $("rememberToken").checked);
  });
  $("albumSearch").addEventListener("input", renderAlbums);
  $("photoSearch").addEventListener("input", (e) => { st.query = e.target.value; renderGrid(); });
  $("frameSelect").addEventListener("change", (e) => { st.frame = e.target.value; renderGrid(); });
  $("targetAlbum").addEventListener("change", () => {});
  $("newAlbumBtn").addEventListener("click", newAlbumDialog);
  $("uploadBtn").addEventListener("click", openUploadModal);
  $("uploadCancel").addEventListener("click", () => { if (!st.busy) closeUploadModal(); });
  $("uploadOk").addEventListener("click", doUpload);
  $("uploadModal").addEventListener("click", (e) => {
    if (e.target === $("uploadModal") && !st.busy) closeUploadModal();
  });
  $("uploadFiles").addEventListener("change", (e) => { addUploadFiles(e.target.files); e.target.value = ""; });
  $("dropZone").addEventListener("click", () => $("uploadFiles").click());
  $("dropZone").addEventListener("dragover", (e) => { e.preventDefault(); $("dropZone").classList.add("over"); });
  $("dropZone").addEventListener("dragleave", () => $("dropZone").classList.remove("over"));
  $("dropZone").addEventListener("drop", (e) => {
    e.preventDefault(); $("dropZone").classList.remove("over");
    addUploadFiles(e.dataTransfer.files);
  });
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
    if (e.key === "Escape") {
      if (!$("confirmModal").hidden) closeModal(false);
      else if (!$("uploadModal").hidden && !st.busy) closeUploadModal();
    }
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
