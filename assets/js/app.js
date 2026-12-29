(function () {
  "use strict";

  const data = window.PORTFOLIO_DATA;
  if (!data || !Array.isArray(data.photos) || !Array.isArray(data.albums)) return;

  const all = data.photos;
  const albums = data.albums;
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
    view: "index",
    query: "",
    year: "all",
    month: "",
    filter: "all",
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
  $("statAlbums").textContent = data.albumCount || albums.length;
  $("statCount").textContent = data.count || all.length;
  $("statYears").textContent = (data.years || []).length;
  $("heroKicker").textContent = `${data.dateRange} · A VISUAL ARCHIVE`;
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

  function photoCard(p, index) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "card";
    card.setAttribute("aria-label", `查看 ${p.title}`);
    card.style.animationDelay = `${Math.min(index, 12) * 25}ms`;
    const img = document.createElement("img");
    img.src = p.thumb;
    img.alt = p.title;
    img.loading = index < 24 ? "eager" : "lazy";
    img.decoding = "async";
    img.width = p.thumbW;
    img.height = p.thumbH;
    img.style.aspectRatio = `${p.thumbW} / ${p.thumbH}`;
    const overlay = document.createElement("span");
    overlay.className = "card-overlay";
    overlay.innerHTML = `<strong>${esc(p.title)}</strong><small>${esc(p.date || "珍藏影像")} · ${esc(p.albumName)}</small>`;
    card.append(img, overlay);
    card.addEventListener("click", () => openLightbox(index, state.list));
    return card;
  }

  function fillGallery(el, list) {
    el.innerHTML = "";
    state.list = list;
    const frag = document.createDocumentFragment();
    list.forEach((p, i) => frag.appendChild(photoCard(p, i)));
    el.appendChild(frag);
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
    if (state.sort === "asc") list.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    else if (state.sort === "desc") list.sort((a, b) => b.date.localeCompare(a.date) || a.id - b.id);
    else list = shuffle(list);
    fillGallery($("gallery"), list);
    $("resultCount").textContent = `${list.length} / ${all.length} 幅`;
    $("empty").hidden = list.length > 0;
  }

  function renderArchive() {
    document.querySelector(".hero").hidden = false;
    header.classList.toggle("scrolled", window.scrollY > 40);
    $("archive").hidden = false;
    $("albumDetail").hidden = true;
    $("indexView").hidden = state.view !== "index";
    $("cardsView").hidden = state.view !== "cards";
    $("allView").hidden = state.view !== "all";
    $("archiveTools").hidden = state.view === "all";
    document.querySelectorAll("#viewTabs .tab").forEach((t) => {
      const active = t.dataset.view === state.view;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", String(active));
    });
    if (state.view === "index") renderIndexView();
    else if (state.view === "cards") renderCardsView();
    else renderAllView();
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

  // Footprints
  function renderMonthChart() {
    const counts = new Map();
    all.forEach((p) => {
      if (p.month) counts.set(p.month, (counts.get(p.month) || 0) + 1);
    });
    const entries = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const max = Math.max(1, ...entries.map((e) => e[1]));
    const chart = $("monthChart");
    chart.innerHTML = "";
    entries.forEach(([ym, n]) => {
      const col = document.createElement("button");
      col.type = "button";
      col.className = "month-col";
      col.title = `${ym}：${n} 幅，点击定位对应目录`;
      col.innerHTML = `
        <span class="month-count">${n}</span>
        <div class="bar-wrap"><div class="bar" style="height:${Math.max(6, Math.round((n / max) * 140))}px"></div></div>
        <span class="month-label">${esc(ym.slice(2).replace("-", "."))}</span>`;
      col.addEventListener("click", () => {
        state.month = state.month === ym ? "" : ym;
        state.year = "all";
        state.query = "";
        $("yearSelect").value = "all";
        $("searchInput").value = "";
        state.view = "index";
        renderRail();
        renderArchive();
        $("archive").scrollIntoView({ behavior: "smooth", block: "start" });
      });
      chart.appendChild(col);
    });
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
    const qbtns = $("lbQuickGrid").querySelectorAll("button");
    if (qbtns.length === list.length) {
      qbtns.forEach((b, i) => b.classList.toggle("active", i === state.current));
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

  async function shareCurrent() {
    const p = state.list[state.current];
    if (!p) return;
    const album = albumById.get(p.album);
    const url = location.href.split("#")[0] + (album ? `#album=${encodeURIComponent(album.id)}` : "");
    if (navigator.share) {
      try {
        await navigator.share({ title: `${p.title} · 山河行记`, url });
        return;
      } catch (e) { if (e && e.name === "AbortError") return; }
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast("链接已复制到剪贴板");
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); showToast("链接已复制到剪贴板"); }
      catch (err) { showToast("请手动复制地址栏链接"); }
      ta.remove();
    }
  }

  let quickListKey = "";
  function renderQuickGrid(list, key) {
    $("lbQuickGrid").innerHTML = list.map((p, i) =>
      `<button type="button" data-i="${i}" title="${i + 1}. ${esc(p.title || p.filename)}"><img src="${esc(p.thumb)}" alt="" loading="lazy"><span>${String(i + 1).padStart(3, "0")}</span></button>`
    ).join("");
    quickListKey = key;
    $("lbQuickGrid").querySelectorAll("button").forEach((b, i) =>
      b.classList.toggle("active", i === state.current)
    );
  }

  function openQuickNav() {
    const key = state.list.map((p) => p.id).join(",");
    if (key !== quickListKey) renderQuickGrid(state.list, key);
    $("lbQuick").hidden = false;
    $("lbJumpInput").value = "";
    $("lbJumpInput").focus();
    const grid = $("lbQuickGrid");
    const active = grid.querySelector("button.active");
    if (active) {
      grid.scrollTop = Math.max(0, active.offsetTop - grid.clientHeight / 2 + active.clientHeight / 2);
    }
  }

  function closeQuickNav() {
    $("lbQuick").hidden = true;
  }

  function jumpToNumber() {
    const n = parseInt($("lbJumpInput").value, 10);
    if (!Number.isFinite(n) || n < 1 || n > state.list.length) {
      showToast(`请输入 1 – ${state.list.length} 之间的序号`);
      return;
    }
    closeQuickNav();
    showSlide(n - 1);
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
    closeQuickNav();
    $("lbToast").hidden = true;
    lbImage.removeAttribute("src");
    lbBackdrop.removeAttribute("src");
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  $("lbClose").addEventListener("click", closeLightbox);
  $("lbFullscreen").addEventListener("click", toggleFullscreen);
  $("lbShare").addEventListener("click", shareCurrent);
  $("lbQuickNav").addEventListener("click", () => ($("lbQuick").hidden ? openQuickNav() : closeQuickNav()));
  $("lbQuickClose").addEventListener("click", closeQuickNav);
  $("lbJumpGo").addEventListener("click", jumpToNumber);
  $("lbJumpInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); jumpToNumber(); }
    if (e.key === "Escape") { e.stopPropagation(); closeQuickNav(); }
  });
  $("lbQuickGrid").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-i]");
    if (btn) { closeQuickNav(); showSlide(Number(btn.dataset.i)); }
  });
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
    const quickOpen = !$("lbQuick").hidden;
    if (e.key === "Escape") { quickOpen ? closeQuickNav() : closeLightbox(); return; }
    if (e.target && e.target.tagName === "INPUT") return;
    if (e.key === "ArrowLeft") showSlide(state.current - 1);
    if (e.key === "ArrowRight") showSlide(state.current + 1);
    if (e.key === "f" || e.key === "F") toggleFullscreen();
    if (e.key === "s" || e.key === "S") shareCurrent();
    if (e.key === "g" || e.key === "G") (quickOpen ? closeQuickNav() : openQuickNav());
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
  $("searchInput").addEventListener("input", (e) => {
    state.query = e.target.value;
    if (state.view === "all") state.view = "index";
    renderArchive();
  });
  $("yearSelect").addEventListener("change", (e) => {
    state.year = e.target.value;
    state.month = "";
    renderRail();
    renderArchive();
  });
  $("sortSelect").addEventListener("change", (e) => {
    state.sort = e.target.value;
    renderAllView();
  });
  $("backToIndex").addEventListener("click", closeAlbum);
  window.addEventListener("hashchange", syncFromHash);
  window.addEventListener("scroll", () => {
    header.classList.toggle("scrolled", window.scrollY > 40);
  }, { passive: true });

  function syncFromHash() {
    const m = location.hash.match(/^#album=(.+)$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (albumById.has(id)) { renderAlbumDetail(id, false); return; }
    }
    if (state.albumId) {
      state.albumId = null;
      renderArchive();
    }
  }

  renderRail();
  renderYearSelect();
  renderFilters();
  renderMonthChart();
  renderArchive();
  syncFromHash();
})();
