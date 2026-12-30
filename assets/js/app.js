(function () {
  "use strict";

  const data = window.PORTFOLIO_DATA;
  if (!data || !Array.isArray(data.photos) || !Array.isArray(data.albums)) return;

  const all = data.photos;
  const albums = data.albums;
  const videos = (window.PORTFOLIO_VIDEOS && Array.isArray(window.PORTFOLIO_VIDEOS.videos))
    ? window.PORTFOLIO_VIDEOS.videos : [];
  const byId = new Map(all.map((p) => [p.id, p]));
  const albumById = new Map(albums.map((a) => [a.id, a]));
  albums.forEach((a, i) => { a.index = i + 1; });

  // Map albums to all months represented by their photos (for footprint jumps)
  const albumMonths = new Map();
  all.forEach((p) => {
    if (!p.month || !p.album) return;
    if (!albumMonths.has(p.album)) albumMonths.set(p.album, new Set());
    albumMonths.get(p.album).add(p.month);
  });

  const state = {
    view: "all",
    query: "",
    year: "all",
    month: "",
    filter: "all",
    albumFilter: "all",
    sort: "desc",
    albumId: null,
    archiveScroll: 0,
    list: [],
    current: -1,
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
  const fmtDate = (d) => d ? d.replace(/-/g, ".") : "未标注日期";

  const header = $("header");
  const lightbox = $("lightbox");
  const lbImage = $("lbImage");
  const lbTitle = $("lbTitle");
  const lbMeta = $("lbMeta");
  const lbCounter = $("lbCounter");
  const lbBackdrop = $("lbBackdrop");
  const lbFilm = $("lbFilm");
  const lbInfoText = $("lbInfoText");
  const lbDownload = $("lbDownload");

  // Header & static info
  $("statAlbums") && ($("statAlbums").textContent = albums.length);
  $("statCount") && ($("statCount").textContent = all.length);
  $("statYears") && ($("statYears").textContent = (data.years || []).length);
  $("heroStats").textContent = `${data.dateRange} · ${albums.length} 个目录 · ${all.length} 张` + (videos.length ? ` · ${videos.length} 个视频` : "");
  $("worksCount").textContent = `共 ${all.length} 张`;
  $("aboutAlbums").textContent = `${albums.length} 个`;
  $("aboutCount").textContent = `${all.length} 幅`;
  $("aboutRange").textContent = data.dateRange || "";
  $("year").textContent = new Date().getFullYear();
  $("heroBg").style.backgroundImage = 'url("assets/hero.jpg")';

  // Year rail & selector
  const yearStats = new Map();
  albums.forEach((a) => {
    const key = a.year || "未分类";
    const s = yearStats.get(key) || { albums: 0, photos: 0 };
    s.albums += 1;
    s.photos += a.count;
    yearStats.set(key, s);
  });
  const yearKeys = [...yearStats.keys()].sort((a, b) => {
    if (a === "未分类") return 1;
    if (b === "未分类") return -1;
    return b.localeCompare(a);
  });

  function renderRail() {
    const rail = $("yearRail");
    rail.innerHTML = '<div class="rail-title">YEAR INDEX</div>';
    const makeItem = (key, label) => {
      const s = yearStats.get(key);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rail-item" + (key === "未分类" ? " uncat" : "") + (state.year === key ? " active" : "");
      btn.innerHTML = `<strong>${label}</strong><small>${s.albums} 卷 · ${s.photos} 幅</small>`;
      btn.addEventListener("click", () => {
        state.year = state.year === key ? "all" : key;
        state.month = "";
        $("yearSelect").value = state.year;
        renderRail();
        renderArchive();
        const target = $(`year-${key}`);
        if (state.view === "index" && target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
      rail.appendChild(btn);
    };
    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "rail-item" + (state.year === "all" ? " active" : "");
    allBtn.innerHTML = `<strong>全部</strong><small>${albums.length} 卷 · ${all.length} 幅</small>`;
    allBtn.addEventListener("click", () => {
      state.year = "all";
      state.month = "";
      $("yearSelect").value = "all";
      renderRail();
      renderArchive();
    });
    rail.appendChild(allBtn);
    yearKeys.forEach((k) => makeItem(k, k));
  }

  function renderYearSelect() {
    const sel = $("yearSelect");
    sel.innerHTML = '<option value="all">全部年份</option>' +
      yearKeys.map((k) => `<option value="${esc(k)}">${esc(k)} (${yearStats.get(k).albums})</option>`).join("");
    sel.value = state.year;
  }

  function renderAlbumSelect() {
    const sel = $("albumSelect");
    sel.innerHTML = '<option value="all">全部目录</option>' +
      albums.map((a) => `<option value="${esc(a.id)}">${String(a.index).padStart(3, "0")} · ${esc(a.name)} (${a.count})</option>`).join("");
    sel.value = state.albumFilter;
  }

  function filteredAlbums() {
    const q = state.query.trim().toLowerCase();
    return albums.filter((a) => {
      if (state.year !== "all" && a.year !== state.year) return false;
      if (state.month) {
        const months = albumMonths.get(a.id);
        if (!months || !months.has(state.month)) return false;
      }
      if (q) {
        const hay = `${a.name} ${a.dir} ${a.date} ${a.endDate} ${a.year}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  // Justified rows: no crop, equal height per row, fills container width (reference layout)
  const masonryCache = new WeakMap();
  function renderJustified(el, list, startIndex) {
    const prev = masonryCache.get(el);
    if (prev && prev.list === list && prev.width === el.clientWidth) return;
    masonryCache.set(el, { list, width: el.clientWidth });

    const gap = window.innerWidth <= 760 ? 8 : 12;
    const c = Math.max(240, el.clientWidth);
    const cols = window.innerWidth >= 1024 ? 6 : window.innerWidth >= 640 ? 3 : 2;
    const target = (c - gap * (cols - 1)) / cols;

    el.innerHTML = "";
    const frag = document.createDocumentFragment();
    let n = 0;
    let seq = 0;
    while (n < list.length) {
      let sum = 0;
      let count = 0;
      const ratioOf = (p) => (p.thumbW && p.thumbH) ? p.thumbW / p.thumbH : (p.width / p.height || 1.5);
      while (n + count < list.length) {
        const r = ratioOf(list[n + count]);
        const v = (c - gap * count) / (sum + r);
        if (count > 0 && (sum * target + gap * count >= c || (count >= 2 && v < target * 0.72))) break;
        sum += r;
        count++;
        if (count >= cols) break;
      }
      if (!count) count = 1;
      const rowH = (n + count >= list.length) ? target : (c - gap * (count - 1)) / sum;
      const row = document.createElement("div");
      row.className = "masonry-row";
      for (let k = 0; k < count; k++) {
        const idx = n + k;
        const p = list[idx];
        const r = ratioOf(p);
        const card = document.createElement("button");
        card.type = "button";
        card.className = "masonry-item";
        card.setAttribute("aria-label", `查看 ${p.title}`);
        card.style.flex = `${r} 1 0`;
        card.style.height = `${rowH}px`;
        const img = document.createElement("img");
        img.src = p.thumb;
        img.alt = p.title;
        img.loading = seq < 24 ? "eager" : "lazy";
        img.decoding = "async";
        img.width = p.thumbW || p.width;
        img.height = p.thumbH || p.height;
        const overlay = document.createElement("span");
        overlay.className = "card-overlay";
        overlay.innerHTML = `<strong>${esc(p.title)}</strong><small>${esc(p.date || "珍藏影像")} · ${esc(p.albumName || "")}</small>`;
        card.append(img, overlay);
        const pos = startIndex === undefined ? idx : startIndex + idx;
        card.addEventListener("click", () => openLightbox(pos, state.list));
        row.appendChild(card);
        seq++;
      }
      frag.appendChild(row);
      n += count;
    }
    el.appendChild(frag);
  }

  function fillGallery(el, list) {
    state.list = list;
    renderJustified(el, list, 0);
  }

  function renderIndexView() {
    const list = filteredAlbums();
    const el = $("indexView");
    el.innerHTML = "";
    const groups = new Map();
    list.forEach((a) => {
      const key = a.year || "未分类";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(a);
    });
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === "未分类") return 1;
      if (b === "未分类") return -1;
      return b.localeCompare(a);
    });
    keys.forEach((key) => {
      const items = groups.get(key);
      const photos = items.reduce((n, a) => n + a.count, 0);
      const block = document.createElement("div");
      block.className = "year-block";
      block.id = `year-${key}`;
      const heading = document.createElement("div");
      heading.className = "year-heading";
      heading.innerHTML = `<span class="year-num">${esc(key)}</span><span class="year-meta">${items.length} 个目录 · ${photos} 幅影像${state.month ? " · " + fmtDate(state.month) : ""}</span>`;
      block.appendChild(heading);
      items.forEach((a) => {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "index-row";
        row.innerHTML = `
          <span class="row-no">${String(a.index).padStart(3, "0")}</span>
          <span class="row-date">${esc(fmtDate(a.date))}</span>
          <span class="row-thumb"><img src="${esc(a.cover)}" alt="" loading="lazy" decoding="async" /></span>
          <span class="row-main"><span class="row-name">${esc(a.name)}</span><span class="row-dir">${esc(a.dir)}</span></span>
          <span class="row-count">${a.count} 幅</span>
          <span class="row-arrow">↗</span>`;
        row.addEventListener("click", () => openAlbum(a.id));
        block.appendChild(row);
      });
      el.appendChild(block);
    });
    $("albumEmpty").hidden = list.length > 0;
  }

  function renderCardsView() {
    const list = filteredAlbums();
    const el = $("cardsView");
    el.innerHTML = "";
    const grid = document.createElement("div");
    grid.className = "album-grid";
    list.forEach((a, i) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "album-card";
      card.style.animationDelay = `${Math.min(i, 12) * 25}ms`;
      card.innerHTML = `
        <span class="album-cover">
          <img src="${esc(a.cover)}" alt="${esc(a.name)}" loading="${i < 12 ? "eager" : "lazy"}" decoding="async" />
          <span class="album-count">${a.count} 幅</span>
        </span>
        <span class="album-info">
          <span class="album-date">${esc(fmtDate(a.date))}${a.endDate && a.endDate !== a.date ? " — " + esc(a.endDate.slice(5).replace("-", ".")) : ""}</span>
          <span class="album-title">${esc(a.name)}</span>
          <span class="album-dir">${esc(a.dir)}</span>
        </span>`;
      card.addEventListener("click", () => openAlbum(a.id));
      grid.appendChild(card);
    });
    el.appendChild(grid);
    $("albumEmpty").hidden = list.length > 0;
  }

  // Flat gallery filters
  const photoYears = [...new Set(all.map((p) => p.year).filter(Boolean))].sort().reverse();
  const filterDefs = [
    { key: "all", label: "全部", test: () => true },
    { key: "panorama", label: "宽幅全景", test: (p) => p.frame === "panorama" },
    { key: "standard", label: "标准画幅", test: (p) => p.frame === "standard" },
    { key: "vertical", label: "竖幅 / 方幅", test: (p) => p.frame === "portrait" || p.frame === "square" },
    ...photoYears.map((y) => ({ key: y, label: y, test: (p) => p.year === y })),
  ];

  function renderFilters() {
    const el = $("filters");
    el.innerHTML = "";
    filterDefs.forEach((f) => {
      const count = all.filter(f.test).length;
      if (!count) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (state.filter === f.key ? " active" : "");
      btn.innerHTML = `${esc(f.label)}<span>${count}</span>`;
      btn.addEventListener("click", () => {
        state.filter = f.key;
        renderFilters();
        renderAllView();
      });
      el.appendChild(btn);
    });
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function renderAllView() {
    const def = filterDefs.find((f) => f.key === state.filter) || filterDefs[0];
    let list = all.filter(def.test);
    if (state.albumFilter !== "all") list = list.filter((p) => p.album === state.albumFilter);
    if (state.sort === "asc") list.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    else if (state.sort === "desc") list.sort((a, b) => b.date.localeCompare(a.date) || a.id - b.id);
    else list = shuffle(list);
    fillGallery($("masonry"), list);
    $("worksCount").textContent = `共 ${all.length} 张`;
    $("resultCount").textContent = `${list.length} / ${all.length} 幅`;
    $("empty").hidden = list.length > 0;
  }

  function renderVideosView() {
    const el = $("videoGrid");
    el.innerHTML = "";
    const list = videos.slice().sort((a, b) => {
      const da = a.date || "", db = b.date || "";
      if (da !== db) return da ? (db ? db.localeCompare(da) : -1) : 1;
      return (a.id || 0) - (b.id || 0);
    });
    list.forEach((v, i) => {
      const card = document.createElement("a");
      card.className = "video-card";
      card.href = v.url || "#";
      card.target = "_blank";
      card.rel = "noopener noreferrer";
      card.style.animationDelay = `${Math.min(i, 12) * 30}ms`;
      const no = String(v.id || i + 1).padStart(2, "0");
      card.innerHTML = `
        <span class="video-cover">
          ${v.cover ? `<img src="${esc(v.cover)}" alt="" loading="${i < 12 ? "eager" : "lazy"}" decoding="async" referrerpolicy="no-referrer" />` : ""}
          <span class="video-play" aria-hidden="true">▶</span>
          <span class="video-no">${no}</span>
          ${v.duration ? `<span class="video-dur">${esc(v.duration)}</span>` : ""}
        </span>
        <span class="video-info">
          <span class="video-title">${esc(v.title || "未命名视频")}</span>
          <span class="video-meta">${esc(v.date || "抖音作品")}${v.plays ? " · " + esc(v.plays) + " 播放" : ""}</span>
          <span class="video-link">在抖音观看 ↗</span>
        </span>`;
      el.appendChild(card);
    });
    $("videoCount").textContent = `共 ${videos.length} 个视频`;
    $("videoEmpty").hidden = videos.length > 0;
  }

  function renderArchive() {
    document.querySelector(".hero").hidden = false;
    header.classList.toggle("scrolled", window.scrollY > 40);
    $("archive").hidden = false;
    $("albumDetail").hidden = true;
    $("allView").hidden = state.view !== "all";
    $("indexLayout").hidden = !(state.view === "index" || state.view === "cards");
    $("indexView").hidden = state.view !== "index";
    $("cardsView").hidden = state.view !== "cards";
    $("videosView").hidden = state.view !== "videos";
    document.querySelectorAll("#viewTabs .tab").forEach((t) => {
      const active = t.dataset.view === state.view;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", String(active));
    });
    if (state.view === "all") renderAllView();
    else if (state.view === "index") renderIndexView();
    else if (state.view === "cards") renderCardsView();
    else renderVideosView();
  }

  // Album detail
  function renderAlbumDetail(id, pushHash) {
    const a = albumById.get(id);
    if (!a) { closeAlbum(); return; }
    const pos = albums.indexOf(a);
    const prev = pos > 0 ? albums[pos - 1] : null;
    const next = pos < albums.length - 1 ? albums[pos + 1] : null;

    state.albumId = id;
    document.querySelector(".hero").hidden = true;
    header.classList.add("scrolled");
    $("archive").hidden = true;
    $("albumDetail").hidden = false;
    $("crumbPath").textContent = `${a.year || "归档"} / ${a.dir}`;

    const range = a.endDate && a.endDate !== a.date
      ? `${fmtDate(a.date)} — ${fmtDate(a.endDate)}`
      : fmtDate(a.date);
    $("albumHead").innerHTML = `
      <div class="album-hero-img"><img src="${esc(a.coverLarge)}" alt="${esc(a.name)}" /></div>
      <div class="album-copy">
        <p class="album-kicker">DIRECTORY ${String(a.index).padStart(3, "0")} / ${albums.length}</p>
        <h2>${esc(a.name)}</h2>
        <div class="album-facts">
          <span>拍摄日期 <strong>${esc(range)}</strong></span>
          <span>影像数量 <strong>${a.count} 幅</strong></span>
        </div>
        <div class="album-dir-line">${esc(a.dir)}</div>
      </div>`;

    const pager = $("albumPager");
    pager.innerHTML = "";
    const pagerBtn = (target, label) => {
      if (!target) return document.createTextNode("");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pager-btn";
      btn.innerHTML = `${label}<strong>${esc(target.name)}</strong>`;
      btn.addEventListener("click", () => renderAlbumDetail(target.id, true));
      return btn;
    };
    pager.append(pagerBtn(next, "下一目录 →"), pagerBtn(prev, "← 上一目录"));

    const photos = a.photoIds.map((pid) => byId.get(pid)).filter(Boolean);
    fillGallery($("albumGallery"), photos);
    if (pushHash) history.replaceState(null, "", `#album=${encodeURIComponent(id)}`);
    window.scrollTo(0, 0);
  }

  function openAlbum(id) {
    state.archiveScroll = window.scrollY;
    renderAlbumDetail(id, true);
  }

  function closeAlbum() {
    state.albumId = null;
    renderArchive();
    if (location.hash.startsWith("#album=")) history.replaceState(null, "", "#archive");
    window.scrollTo({ top: state.archiveScroll || $("archive").offsetTop - 70, behavior: "auto" });
  }

  // Lightbox
  const frameLabel = { panorama: "宽幅全景", standard: "标准画幅", portrait: "竖幅", square: "方幅" };

  function infoLine(p) {
    const parts = [];
    const m = (p.filename || "").match(/^(20\d{6})(?:_(\d{6}))?/);
    if (m) {
      const d = m[1];
      const t = m[2] ? ` ${m[2].slice(0, 2)}:${m[2].slice(2, 4)}:${m[2].slice(4, 6)}` : "";
      parts.push(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}${t}`);
    } else if (p.date) parts.push(p.date);
    if (p.albumName) parts.push(p.albumName.replace(/^20\d{6}[-_.]?\d{0,4}[_\s]+/, ""));
    parts.push(frameLabel[p.frame] || "影像");
    parts.push(`${p.width} × ${p.height}`);
    if (p.filename) parts.push(p.filename);
    return parts.join("  ·  ");
  }

  function renderFilm(list) {
    lbFilm.innerHTML = list.map((p, i) =>
      `<button type="button" data-i="${i}" title="${esc(p.title || p.filename)}"><img src="${esc(p.thumb)}" alt="" loading="lazy"></button>`
    ).join("");
  }

  function showSlide(index) {
    const list = state.list;
    if (!list.length) return;
    state.current = (index + list.length) % list.length;
    const p = list[state.current];
    lbImage.src = p.large;
    lbBackdrop.src = p.thumb;
    lbImage.alt = p.title;
    lbTitle.textContent = p.title;
    lbMeta.textContent = `${p.date || "未知日期"} · ${frameLabel[p.frame] || "影像"} · ${p.width} × ${p.height} · ${p.albumName}`;
    lbCounter.textContent = `${state.current + 1} / ${list.length}`;
    lbInfoText.textContent = infoLine(p);
    lbDownload.href = p.large;
    lbDownload.setAttribute("download", p.filename.replace(/\.[^.]+$/, "") + ".jpg");
    const btns = lbFilm.querySelectorAll("button");
    btns.forEach((b, i) => b.classList.toggle("active", i === state.current));
    const active = btns[state.current];
    if (active) {
      const target = active.offsetLeft - lbFilm.clientWidth / 2 + active.clientWidth / 2;
      lbFilm.scrollTo({ left: Math.max(0, target), behavior: "smooth" });
    }
    [state.current - 1, state.current + 1].forEach((i) => {
      const n = list[(i + list.length) % list.length];
      if (n) { const pre = new Image(); pre.src = n.large; }
    });
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = $("lbToast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  async function copyPhotoLink() {
    const p = state.list[state.current];
    if (!p) return;
    const album = albumById.get(p.album);
    const url = location.href.split("#")[0] + (album ? `#album=${encodeURIComponent(album.id)}&photo=${p.id}` : `#photo=${p.id}`);
    try {
      await navigator.clipboard.writeText(url);
      showToast("照片链接已复制");
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); showToast("照片链接已复制"); }
      catch (err) { showToast("请手动复制地址栏链接"); }
      ta.remove();
    }
  }

  function setZoom100(on) {
    $("lbStage").classList.toggle("zoom-100", on);
    $("lbZoom100").classList.toggle("is-active", on);
    $("lbZoom100").title = on ? "适应屏幕 (Z)" : "原图 100% (Z)";
    if (on) {
      $("lbStage").scrollTo(0, 0);
      showToast("原图 100% · 可滚动查看");
    }
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (lightbox.requestFullscreen) {
      lightbox.requestFullscreen().catch(() => {});
    }
  }

  function openLightbox(index, list) {
    if (list && list.length) state.list = list;
    renderFilm(state.list);
    lightbox.hidden = false;
    document.body.classList.add("lb-open");
    showSlide(index);
    $("lbClose").focus();
  }

  function closeLightbox() {
    lightbox.hidden = true;
    document.body.classList.remove("lb-open");
    setZoom100(false);
    $("lbToast").hidden = true;
    lbImage.removeAttribute("src");
    lbBackdrop.removeAttribute("src");
    if (location.hash.includes("&photo=") || location.hash.startsWith("#photo=")) {
      const am = location.hash.match(/^#album=([^&]+)/);
      history.replaceState(null, "", am ? `#album=${am[1]}` : "#archive");
    }
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  $("lbClose").addEventListener("click", closeLightbox);
  $("lbFullscreen").addEventListener("click", toggleFullscreen);
  $("lbShare").addEventListener("click", copyPhotoLink);
  $("lbZoom100").addEventListener("click", () => setZoom100(!$("lbStage").classList.contains("zoom-100")));
  $("lbPrev").addEventListener("click", () => showSlide(state.current - 1));
  $("lbNext").addEventListener("click", () => showSlide(state.current + 1));
  lbFilm.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-i]");
    if (btn) showSlide(Number(btn.dataset.i));
  });
  $("lbStage").addEventListener("click", (e) => {
    if (e.target === $("lbStage")) closeLightbox();
  });
  document.addEventListener("fullscreenchange", () => {
    const on = !!document.fullscreenElement;
    $("lbFullscreen").classList.toggle("is-active", on);
    $("lbFullscreen").title = on ? "退出全屏 (F)" : "全屏 (F)";
  });
  document.addEventListener("keydown", (e) => {
    if (lightbox.hidden) return;
    if (e.key === "Escape") { closeLightbox(); return; }
    if (e.target && e.target.tagName === "INPUT") return;
    if (e.key === "ArrowLeft") showSlide(state.current - 1);
    if (e.key === "ArrowRight") showSlide(state.current + 1);
    if (e.key === "f" || e.key === "F") toggleFullscreen();
    if (e.key === "s" || e.key === "S") copyPhotoLink();
    if (e.key === "z" || e.key === "Z") setZoom100(!$("lbStage").classList.contains("zoom-100"));
    if (e.key === "d" || e.key === "D") $("lbDownload").click();
  });

  let touchX = null;
  lightbox.addEventListener("touchstart", (e) => { touchX = e.changedTouches[0].clientX; }, { passive: true });
  lightbox.addEventListener("touchend", (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    if (Math.abs(dx) > 50) showSlide(state.current + (dx < 0 ? 1 : -1));
    touchX = null;
  }, { passive: true });

  // Controls
  document.querySelectorAll("#viewTabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.view = tab.dataset.view;
      renderArchive();
    });
  });
  document.querySelector('.nav a[data-nav="index"]').addEventListener("click", () => {
    state.view = "index";
    renderArchive();
  });
  document.querySelector('.nav a[data-nav="videos"]').addEventListener("click", () => {
    state.view = "videos";
    renderArchive();
  });
  $("searchInput").addEventListener("input", (e) => {
    state.query = e.target.value;
    renderArchive();
  });
  $("yearSelect").addEventListener("change", (e) => {
    state.year = e.target.value;
    state.month = "";
    renderRail();
    renderArchive();
  });
  $("albumSelect").addEventListener("change", (e) => {
    state.albumFilter = e.target.value;
    renderAllView();
  });
  $("sortSelect").addEventListener("change", (e) => {
    state.sort = e.target.value;
    renderAllView();
  });
  $("backToIndex").addEventListener("click", closeAlbum);

  // 后台管理隐形入口：只在管理员知道的组合键下跳转，页面不渲染任何可见入口
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && String(e.key).toLowerCase() === "m") {
      e.preventDefault();
      location.href = "admin.html";
    }
  });

  window.addEventListener("hashchange", syncFromHash);
  window.addEventListener("scroll", () => {
    header.classList.toggle("scrolled", window.scrollY > 40);
  }, { passive: true });

  // Relayout justified rows on resize
  let resizeTimer = null;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!$("albumDetail").hidden) renderJustified($("albumGallery"), state.list, 0);
      else if (state.view === "all" && !$("allView").hidden) renderJustified($("masonry"), state.list, 0);
    }, 140);
  }, { passive: true });

  function syncFromHash() {
    const m = location.hash.match(/^#album=([^&]+)(?:&photo=(\d+))?$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (albumById.has(id)) {
        renderAlbumDetail(id, false);
        if (m[2]) {
          const pid = Number(m[2]);
          const photos = albumById.get(id).photoIds.map((k) => byId.get(k)).filter(Boolean);
          const idx = photos.findIndex((p) => p.id === pid);
          if (idx >= 0) openLightbox(idx, photos);
        }
        return;
      }
    }
    const pm = location.hash.match(/^#photo=(\d+)$/);
    if (pm) {
      const p = byId.get(Number(pm[1]));
      if (p && albumById.has(p.album)) {
        const album = albumById.get(p.album);
        const photos = album.photoIds.map((k) => byId.get(k)).filter(Boolean);
        renderAlbumDetail(album.id, false);
        const idx = photos.findIndex((x) => x.id === p.id);
        if (idx >= 0) openLightbox(idx, photos);
        return;
      }
    }
    if (state.albumId) {
      state.albumId = null;
      renderArchive();
    }
  }

  renderRail();
  renderYearSelect();
  renderAlbumSelect();
  renderFilters();
  renderArchive();
  syncFromHash();
})();
