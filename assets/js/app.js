(function () {
  "use strict";

  const photoData = window.PORTFOLIO_DATA;
  const videoData = window.PORTFOLIO_VIDEO_CATALOG;
  if (!photoData || !Array.isArray(photoData.photos) || !Array.isArray(photoData.albums)) return;

  function makeCatalog(cfg) {
    const c = Object.assign({}, cfg);
    c.byId = new Map(c.items.map((p) => [p.id, p]));
    c.albumById = new Map(c.albums.map((a) => [a.id, a]));
    c.albums.forEach((a, i) => { a.index = i + 1; });
    c.albumMonths = new Map();
    c.items.forEach((p) => {
      if (!p.month || !p.album) return;
      if (!c.albumMonths.has(p.album)) c.albumMonths.set(p.album, new Set());
      c.albumMonths.get(p.album).add(p.month);
    });
    c.yearStats = new Map();
    c.albums.forEach((a) => {
      const key = a.year || "未分类";
      const s = c.yearStats.get(key) || { albums: 0, photos: 0 };
      s.albums += 1;
      s.photos += a.count;
      c.yearStats.set(key, s);
    });
    c.yearKeys = [...c.yearStats.keys()].sort((a, b) => {
      if (a === "未分类") return 1;
      if (b === "未分类") return -1;
      return b.localeCompare(a);
    });
    const years = [...new Set(c.items.map((p) => p.year).filter(Boolean))].sort().reverse();
    c.filterDefs = [
      { key: "all", label: "全部", test: () => true },
      ...(c.kind === "photo" ? [
        { key: "panorama", label: "宽幅全景", test: (p) => p.frame === "panorama" },
        { key: "standard", label: "标准画幅", test: (p) => p.frame === "standard" },
        { key: "vertical", label: "竖幅 / 方幅", test: (p) => p.frame === "portrait" || p.frame === "square" },
      ] : [
        { key: "landscape", label: "横屏封面", test: (p) => p.frame !== "portrait" },
        { key: "portrait", label: "竖屏封面", test: (p) => p.frame === "portrait" },
      ]),
      ...years.map((y) => ({ key: y, label: y, test: (p) => p.year === y })),
    ];
    return c;
  }

  const catalogs = {
    photo: makeCatalog({
      kind: "photo", label: "照片", unit: "幅",
      items: photoData.photos, albums: photoData.albums,
      dateRange: photoData.dateRange || "",
    }),
    video: makeCatalog({
      kind: "video", label: "视频", unit: "张封面",
      items: (videoData && Array.isArray(videoData.items)) ? videoData.items : [],
      albums: (videoData && Array.isArray(videoData.albums)) ? videoData.albums : [],
      dateRange: (videoData && videoData.dateRange) || "",
    }),
  };
  const active = () => catalogs[state.category];
  const photoAll = catalogs.photo.items;
  const photoAlbums = catalogs.photo.albums;

  const state = {
    category: "photo",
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
    galleryList: [],
    galleryKind: "photo",
    current: -1,
    videoItem: null,
    videoClip: 0,
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
  const fmtDate = (d) => d ? d.replace(/-/g, ".") : "未标注日期";

  const header = $("header");
  const lightbox = $("lightbox");
  const videoPlayer = $("videoPlayer");
  const lbImage = $("lbImage");
  const lbTitle = $("lbTitle");
  const lbMeta = $("lbMeta");
  const lbCounter = $("lbCounter");
  const lbBackdrop = $("lbBackdrop");
  const lbFilm = $("lbFilm");
  const lbInfoText = $("lbInfoText");
  const lbDownload = $("lbDownload");

  // Header & static info
  $("catPhotoMeta").textContent = `${photoAlbums.length} 个目录 · ${photoAll.length} 幅`;
  $("catVideoMeta").textContent = `${catalogs.video.albums.length} 个目录 · ${catalogs.video.items.length} 张封面`;
  $("heroStats").textContent = `${photoData.dateRange} · ${photoAlbums.length} 个目录 · ${photoAll.length} 张 · ${catalogs.video.albums.length} 个视频目录`;
  $("aboutAlbums").textContent = `${photoAlbums.length} 个`;
  $("aboutCount").textContent = `${photoAll.length} 幅`;
  $("aboutVideoAlbums").textContent = `${catalogs.video.albums.length} 个`;
  $("aboutVideoCount").textContent = `${catalogs.video.items.length} 张`;
  $("aboutRange").textContent = photoData.dateRange || catalogs.video.dateRange || "";
  $("year").textContent = new Date().getFullYear();
  $("heroBg").style.backgroundImage = 'url("assets/hero.jpg")';

  function renderRail() {
    const c = active();
    const rail = $("yearRail");
    rail.innerHTML = '<div class="rail-title">YEAR INDEX</div>';
    const makeItem = (key, label) => {
      const s = c.yearStats.get(key);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rail-item" + (key === "未分类" ? " uncat" : "") + (state.year === key ? " active" : "");
      btn.innerHTML = `<strong>${label}</strong><small>${s.albums} 卷 · ${s.photos} ${c.kind === "video" ? "段" : "幅"}</small>`;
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
    allBtn.innerHTML = `<strong>全部</strong><small>${c.albums.length} 卷 · ${c.items.length} ${c.unit}</small>`;
    allBtn.addEventListener("click", () => {
      state.year = "all";
      state.month = "";
      $("yearSelect").value = "all";
      renderRail();
      renderArchive();
    });
    rail.appendChild(allBtn);
    c.yearKeys.forEach((k) => makeItem(k, k));
  }

  function renderYearSelect() {
    const c = active();
    const sel = $("yearSelect");
    sel.innerHTML = '<option value="all">全部年份</option>' +
      c.yearKeys.map((k) => `<option value="${esc(k)}">${esc(k)} (${c.yearStats.get(k).albums})</option>`).join("");
    sel.value = state.year;
  }

  function renderAlbumSelect() {
    const c = active();
    const sel = $("albumSelect");
    sel.innerHTML = '<option value="all">全部目录</option>' +
      c.albums.map((a) => `<option value="${esc(a.id)}">${String(a.index).padStart(3, "0")} · ${esc(a.name)} (${a.count})</option>`).join("");
    sel.value = state.albumFilter;
  }

  function filteredAlbums() {
    const c = active();
    const q = state.query.trim().toLowerCase();
    return c.albums.filter((a) => {
      if (state.year !== "all" && a.year !== state.year) return false;
      if (state.month) {
        const months = c.albumMonths.get(a.id);
        if (!months || !months.has(state.month)) return false;
      }
      if (q) {
        const hay = `${a.name} ${a.dir} ${a.catalog || ""} ${a.date} ${a.endDate} ${a.year}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  // Justified rows: no crop, equal height per row, fills container width (reference layout)
  const masonryCache = new WeakMap();
  function renderJustified(el, list, startIndex, kind) {
    const prev = masonryCache.get(el);
    if (prev && prev.list === list && prev.width === el.clientWidth && prev.kind === kind) return;
    masonryCache.set(el, { list, width: el.clientWidth, kind });

    const gap = window.innerWidth <= 760 ? 8 : 12;
    const c = Math.max(240, el.clientWidth);
    const cols = window.innerWidth >= 1024 ? 6 : window.innerWidth >= 640 ? 3 : 2;
    const target = (c - gap * (cols - 1)) / cols;

    el.innerHTML = "";
    const frag = document.createDocumentFragment();
    let n = 0;
    let seq = 0;
    const ratioOf = (p) => (p.thumbW && p.thumbH) ? p.thumbW / p.thumbH : (p.ratio || p.width / p.height || 1.5);
    while (n < list.length) {
      let sum = 0;
      let count = 0;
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
        card.className = "masonry-item" + (kind === "video" ? " video-item" : "");
        card.setAttribute("aria-label", `${kind === "video" ? "播放" : "查看"} ${p.title}`);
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
        if (kind === "video") {
          const badge = document.createElement("span");
          badge.className = "video-badge";
          badge.innerHTML = `<span class="video-badge-play" aria-hidden="true">▶</span>` +
            (p.clipCount > 1 ? `<span class="video-badge-count">${p.clipCount} 段</span>` : "");
          card.appendChild(badge);
          const direct = p.directUrl || p.url || "";
          if (direct) {
            const link = document.createElement("span");
            link.className = "video-douyin-link";
            link.dataset.url = direct;
            link.textContent = "抖音 ↗";
            link.title = `直接播放：${p.title}`;
            card.appendChild(link);
          }
        }
        const pos = startIndex === undefined ? idx : startIndex + idx;
        card.addEventListener("click", (e) => {
          if (kind === "video") {
            const lk = e.target.closest(".video-douyin-link");
            if (lk) { e.stopPropagation(); window.open(lk.dataset.url, "_blank", "noopener,noreferrer"); return; }
            playVideoItem(p, 0);
          } else openLightbox(pos, state.list);
        });
        row.appendChild(card);
        seq++;
      }
      frag.appendChild(row);
      n += count;
    }
    el.appendChild(frag);
  }

  function fillGallery(el, list, kind) {
    state.galleryList = list;
    state.galleryKind = kind;
    if (kind === "photo") state.list = list;
    renderJustified(el, list, 0, kind);
  }

  function renderIndexView() {
    const c = active();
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
      heading.innerHTML = `<span class="year-num">${esc(key)}</span><span class="year-meta">${items.length} 个目录 · ${photos} ${c.kind === "video" ? "段视频" : "幅影像"}${state.month ? " · " + fmtDate(state.month) : ""}</span>`;
      block.appendChild(heading);
      items.forEach((a) => {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "index-row";
        const links = c.kind === "video" ? (a.urls || (a.url ? [a] : [])) : [];
        const linkHtml = links.length
          ? `<span class="row-links">${links.map((u, i) => `<span class="row-link" data-url="${esc(u.directUrl || u.url)}" title="打开抖音视频：${esc(u.name || a.name)}">抖音${links.length > 1 ? " " + (i + 1) : ""} ↗</span>`).join("")}</span>`
          : '<span class="row-arrow">↗</span>';
        row.innerHTML = `
          <span class="row-no">${String(a.index).padStart(3, "0")}</span>
          <span class="row-date">${esc(fmtDate(a.date))}</span>
          <span class="row-thumb"><img src="${esc(a.cover)}" alt="" loading="lazy" decoding="async" />${c.kind === "video" ? '<span class="row-play" aria-hidden="true">▶</span>' : ""}</span>
          <span class="row-main"><span class="row-name">${esc(a.name)}</span><span class="row-dir">${esc(a.dir)}</span></span>
          <span class="row-count">${a.count} ${c.kind === "video" ? "段" : "幅"}</span>
          ${linkHtml}`;
        row.addEventListener("click", (e) => {
          const lk = e.target.closest(".row-link");
          if (lk) { e.stopPropagation(); window.open(lk.dataset.url, "_blank", "noopener,noreferrer"); return; }
          openAlbum(a.id);
        });
        block.appendChild(row);
      });
      el.appendChild(block);
    });
    $("albumEmpty").hidden = list.length > 0;
  }

  function renderCardsView() {
    const c = active();
    const list = filteredAlbums();
    const el = $("cardsView");
    el.innerHTML = "";
    const grid = document.createElement("div");
    grid.className = "album-grid";
      list.forEach((a, i) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = "album-card" + (c.kind === "video" ? " video-album-card" : "");
        card.style.animationDelay = `${Math.min(i, 12) * 25}ms`;
        const links = c.kind === "video" ? (a.urls || (a.url ? [a] : [])) : [];
        const linkHtml = links.length
          ? `<span class="card-links">${links.map((u, k) => `<span class="card-link" data-url="${esc(u.directUrl || u.url)}" title="打开抖音视频：${esc(u.name || a.name)}">${links.length > 1 ? "视频 " + (k + 1) + " ↗" : "↗"}</span>`).join("")}</span>`
          : "";
        card.innerHTML = `
        <span class="album-cover">
          <img src="${esc(a.cover)}" alt="${esc(a.name)}" loading="${i < 12 ? "eager" : "lazy"}" decoding="async" />
          ${c.kind === "video" ? '<span class="album-play" aria-hidden="true">▶</span>' : ""}
          <span class="album-count">${a.count} ${c.kind === "video" ? "段" : "幅"}</span>
          ${linkHtml}
        </span>
        <span class="album-info">
          <span class="album-date">${esc(fmtDate(a.date))}${a.endDate && a.endDate !== a.date ? " — " + esc(a.endDate.slice(5).replace("-", ".")) : ""}</span>
          <span class="album-title">${esc(a.name)}</span>
          <span class="album-dir">${esc(a.dir)}</span>
        </span>`;
        card.addEventListener("click", (e) => {
          const lk = e.target.closest(".card-link");
          if (lk) { e.stopPropagation(); window.open(lk.dataset.url, "_blank", "noopener,noreferrer"); return; }
          openAlbum(a.id);
        });
        grid.appendChild(card);
      });
    el.appendChild(grid);
    $("albumEmpty").hidden = list.length > 0;
  }

  function renderFilters() {
    const c = active();
    const el = $("filters");
    el.innerHTML = "";
    c.filterDefs.forEach((f) => {
      const count = c.items.filter(f.test).length;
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
    const c = active();
    const def = c.filterDefs.find((f) => f.key === state.filter) || c.filterDefs[0];
    let list = c.items.filter(def.test);
    if (state.albumFilter !== "all") list = list.filter((p) => p.album === state.albumFilter);
    if (state.sort === "asc") list.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    else if (state.sort === "desc") list.sort((a, b) => b.date.localeCompare(a.date) || a.id - b.id);
    else list = shuffle(list);
    fillGallery($("masonry"), list, c.kind);
    $("worksCount").textContent = `共 ${c.items.length} ${c.unit}`;
    $("resultCount").textContent = `${list.length} / ${c.items.length} ${c.kind === "video" ? "张" : "幅"}`;
    $("empty").hidden = list.length > 0;
  }

  function renderArchive() {
    const c = active();
    document.querySelector(".hero").hidden = false;
    header.classList.toggle("scrolled", window.scrollY > 40);
    $("archive").hidden = false;
    $("albumDetail").hidden = true;
    $("allView").hidden = state.view !== "all";
    $("indexLayout").hidden = !(state.view === "index" || state.view === "cards");
    $("indexView").hidden = state.view !== "index";
    $("cardsView").hidden = state.view !== "cards";
    $("sectionTitle").textContent = `${c.label} · ${state.view === "all" ? "全部作品" : state.view === "index" ? "目录索引" : "相册墙"}`;
    $("worksCount").textContent = `共 ${c.items.length} ${c.unit}`;
    document.querySelectorAll("#categorySwitch .category-btn").forEach((b) => {
      const on = b.dataset.category === state.category;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
    document.querySelectorAll('.nav a[data-category]').forEach((a) => {
      a.classList.toggle("active", a.dataset.category === state.category);
    });
    document.querySelectorAll("#viewTabs .tab").forEach((t) => {
      const on = t.dataset.view === state.view;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });
    if (state.view === "all") renderAllView();
    else if (state.view === "index") renderIndexView();
    else renderCardsView();
  }

  function setCategory(cat) {
    if (!catalogs[cat]) return;
    state.category = cat;
    state.year = "all";
    state.month = "";
    state.query = "";
    state.filter = "all";
    state.albumFilter = "all";
    state.albumId = null;
    $("searchInput").value = "";
    $("sortSelect").value = state.sort;
    renderRail();
    renderYearSelect();
    renderAlbumSelect();
    renderFilters();
    renderArchive();
  }

  // Album detail (shared by photo & video)
  function renderAlbumDetail(id, pushHash) {
    const c = active();
    const a = c.albumById.get(id);
    if (!a) { closeAlbum(); return; }
    const pos = c.albums.indexOf(a);
    const prev = pos > 0 ? c.albums[pos - 1] : null;
    const next = pos < c.albums.length - 1 ? c.albums[pos + 1] : null;

    state.albumId = id;
    document.querySelector(".hero").hidden = true;
    header.classList.add("scrolled");
    $("archive").hidden = true;
    $("albumDetail").hidden = false;
    $("crumbPath").textContent = `${c.label} / ${a.year || "归档"} / ${a.dir}`;
    $("backToIndex").textContent = `← 返回${c.label}档案`;

    const range = a.endDate && a.endDate !== a.date
      ? `${fmtDate(a.date)} — ${fmtDate(a.endDate)}`
      : fmtDate(a.date);
    const facts = c.kind === "video"
      ? `<span>拍摄日期 <strong>${esc(range)}</strong></span>
         <span>视频片段 <strong>${a.count} 段</strong></span>
         <span>封面缩略图 <strong>${a.thumbCount || a.itemIds.length} 张</strong></span>`
      : `<span>拍摄日期 <strong>${esc(range)}</strong></span>
         <span>影像数量 <strong>${a.count} 幅</strong></span>`;
    $("albumHead").innerHTML = `
      <div class="album-hero-img"><img src="${esc(a.coverLarge)}" alt="${esc(a.name)}" />
        ${c.kind === "video" ? `<button type="button" class="album-hero-play" id="albumHeroPlay" aria-label="播放视频">▶</button>` : ""}
      </div>
      <div class="album-copy">
        <p class="album-kicker">${c.kind === "video" ? "VIDEO DIRECTORY" : "DIRECTORY"} ${String(a.index).padStart(3, "0")} / ${c.albums.length}</p>
        <h2>${esc(a.name)}</h2>
        <div class="album-facts">${facts}</div>
        <div class="album-dir-line">${esc(a.dir)}</div>
        ${c.kind === "video" && (a.urls || []).length ? `<div class="album-links">${a.urls.map((u, i) => `<a class="album-link" href="${esc(u.directUrl || u.url)}" target="_blank" rel="noopener noreferrer" title="${esc(u.url)}">${a.urls.length > 1 ? "视频 " + (i + 1) : "在抖音观看"} ↗</a>`).join("")}</div>` : ""}
      </div>`;
    if (c.kind === "video") {
      $("albumHeroPlay").addEventListener("click", () => {
        const first = c.byId.get(a.itemIds[0]);
        if (first) playVideoItem(first, 0);
      });
    }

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

    const clipList = $("clipList");
    clipList.innerHTML = "";
    if (c.kind === "video" && a.files && a.files.length) {
      clipList.hidden = false;
      const title = document.createElement("p");
      title.className = "clip-list-title";
      title.textContent = `视频片段 · ${a.files.length} 段`;
      clipList.appendChild(title);
      const grid = document.createElement("div");
      grid.className = "clip-grid";
      a.files.forEach((f, i) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "clip-btn";
        btn.innerHTML = `<span class="clip-play" aria-hidden="true">▶</span><span class="clip-name">${esc(f.name)}</span><span class="clip-size">${f.sizeMB ? f.sizeMB + " MB" : ""}</span>`;
        btn.addEventListener("click", () => {
          const item = c.byId.get(a.itemIds[0]);
          if (item) playVideoItem(item, i);
        });
        grid.appendChild(btn);
      });
      clipList.appendChild(grid);
    } else {
      clipList.hidden = true;
    }

    const items = (a.itemIds || a.photoIds || []).map((pid) => c.byId.get(pid)).filter(Boolean);
    fillGallery($("albumGallery"), items, c.kind);
    if (pushHash) {
      const key = c.kind === "video" ? "valbum" : "album";
      history.replaceState(null, "", `#${key}=${encodeURIComponent(id)}`);
    }
    window.scrollTo(0, 0);
  }

  function openAlbum(id) {
    state.archiveScroll = window.scrollY;
    renderAlbumDetail(id, true);
  }

  function closeAlbum() {
    state.albumId = null;
    renderArchive();
    if (location.hash.startsWith("#album=") || location.hash.startsWith("#valbum=")) {
      history.replaceState(null, "", `#category=${state.category}`);
    }
    window.scrollTo({ top: state.archiveScroll || $("archive").offsetTop - 70, behavior: "auto" });
  }

  // Photo lightbox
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
    const activeBtn = btns[state.current];
    if (activeBtn) {
      const target = activeBtn.offsetLeft - lbFilm.clientWidth / 2 + activeBtn.clientWidth / 2;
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
    const album = catalogs.photo.albumById.get(p.album);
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
      history.replaceState(null, "", am ? `#album=${am[1]}` : "#category=photo");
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
    if (!videoPlayer.hidden) {
      if (e.key === "Escape") { closeVideoPlayer(); return; }
      return;
    }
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

  // Video player
  const vpVideo = $("vpVideo");
  const vpFallback = $("vpFallback");
  let localVideoReady = null;

  // Probe once whether ../avi/ mp4 files are reachable (local preview vs published site).
  async function detectLocalVideo() {
    if (localVideoReady !== null) return localVideoReady;
    const sample = catalogs.video.items.find((i) => i.files && i.files[0]);
    const path = sample && sample.files[0].path;
    if (!path) { localVideoReady = false; return false; }
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      const r = await fetch(path, { method: "HEAD", signal: ctrl.signal });
      clearTimeout(timer);
      localVideoReady = r.ok && Number(r.headers.get("content-length") || 1) > 0;
    } catch (e) {
      localVideoReady = false;
    }
    return localVideoReady;
  }

  function clipLink(item, clipIndex) {
    const f = item && item.files && item.files[clipIndex || 0];
    return (f && (f.directUrl || f.url)) || (item && (item.directUrl || item.url)) || "";
  }

  // One click on a thumbnail: play the local mp4 immediately, or jump straight to the video link.
  async function playVideoItem(item, clipIndex) {
    if (!item) return;
    const idx = clipIndex || 0;
    const ready = localVideoReady === null ? await detectLocalVideo() : localVideoReady;
    if (!ready) {
      const url = clipLink(item, idx);
      if (url) { window.open(url, "_blank", "noopener,noreferrer"); return; }
    }
    openVideoPlayer(item, idx);
  }

  function autoplayVideo() {
    const p = vpVideo.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        vpVideo.muted = true;
        const p2 = vpVideo.play();
        if (p2 && typeof p2.catch === "function") p2.catch(() => {});
      });
    }
  }

  function loadVideoClip(clipIndex) {
    const item = state.videoItem;
    if (!item) return;
    const files = item.files || (item.video ? [{ name: item.video.split("/").pop(), path: item.video, sizeMB: 0 }] : []);
    state.videoClip = Math.max(0, Math.min(clipIndex, files.length - 1));
    const f = files[state.videoClip];
    document.querySelectorAll("#vpClips .clip-btn").forEach((b, i) => b.classList.toggle("active", i === state.videoClip));
    if (!f || !f.path) {
      vpVideo.removeAttribute("src");
      vpFallback.hidden = false;
      return;
    }
    vpFallback.hidden = true;
    vpVideo.poster = item.thumb;
    vpVideo.src = f.path;
    vpVideo.load();
    autoplayVideo();
    renderVideoLinkHint();
  }

  async function copyRawLink(text, btn) {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
      ta.remove();
    }
    const old = btn.textContent;
    btn.textContent = ok ? "已复制 ✓" : "复制失败";
    setTimeout(() => { btn.textContent = old; }, 1800);
  }

  function renderVideoLinkHint() {
    const item = state.videoItem;
    const hint = $("vpLinkHint");
    if (!item) { hint.textContent = ""; return; }
    const files = item.files || [];
    const f = files[state.videoClip];
    const u = (f && (f.directUrl || f.url)) || item.directUrl || item.url;
    const raw = (f && f.url) || item.sourceUrl || item.url || "";
    if (u) {
      hint.innerHTML = `<a class="vp-external" href="${esc(u)}" target="_blank" rel="noopener noreferrer">在抖音观看 ↗</a>` +
        (raw ? `<button type="button" class="vp-copy-link" id="vpCopyLink" title="${esc(raw)}">复制表格原链接</button>` : "");
      const btn = $("vpCopyLink");
      if (btn) btn.addEventListener("click", () => copyRawLink(raw, btn));
    } else {
      hint.textContent = "视频源文件位于本地 avi/ 目录，未随静态站点发布；可在视频数据中填写在线链接替代。";
    }
  }

  vpVideo.addEventListener("error", () => {
    if (vpVideo.getAttribute("src")) vpFallback.hidden = false;
  });

  function openVideoPlayer(item, clipIndex) {
    if (!item) return;
    state.videoItem = item;
    $("vpTitle").textContent = item.title || "未命名视频";
    $("vpMeta").textContent = `${fmtDate(item.date)} · ${item.albumName || ""} · ${item.source || ""}`;
    const files = item.files || (item.video ? [{ name: item.video.split("/").pop(), path: item.video, sizeMB: 0 }] : []);
    const box = $("vpClips");
    box.innerHTML = "";
    files.forEach((f, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "clip-btn";
      btn.innerHTML = `<span class="clip-play" aria-hidden="true">▶</span><span class="clip-name">${esc(f.name)}</span><span class="clip-size">${f.sizeMB ? f.sizeMB + " MB" : ""}</span>`;
      btn.addEventListener("click", () => loadVideoClip(i));
      box.appendChild(btn);
    });
    videoPlayer.hidden = false;
    document.body.classList.add("vp-open");
    loadVideoClip(clipIndex || 0);
    $("vpClose").focus();
  }

  function closeVideoPlayer() {
    videoPlayer.hidden = true;
    document.body.classList.remove("vp-open");
    vpVideo.pause();
    vpVideo.muted = false;
    vpVideo.removeAttribute("src");
    vpVideo.load();
    state.videoItem = null;
  }

  $("vpClose").addEventListener("click", closeVideoPlayer);
  videoPlayer.addEventListener("click", (e) => {
    if (e.target === videoPlayer) closeVideoPlayer();
  });

  // Controls
  document.querySelectorAll("#categorySwitch .category-btn").forEach((btn) => {
    btn.addEventListener("click", () => setCategory(btn.dataset.category));
  });
  document.querySelectorAll('.nav a[data-category]').forEach((a) => {
    a.addEventListener("click", () => setCategory(a.dataset.category));
  });
  document.querySelectorAll("#viewTabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.view = tab.dataset.view;
      renderArchive();
    });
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
      if (!$("albumDetail").hidden) renderJustified($("albumGallery"), state.galleryList, 0, state.galleryKind);
      else if (state.view === "all" && !$("allView").hidden) renderJustified($("masonry"), state.galleryList, 0, state.category);
    }, 140);
  }, { passive: true });

  function syncCategoryUI() {
    renderRail();
    renderYearSelect();
    renderAlbumSelect();
    renderFilters();
  }

  function syncFromHash() {
    const h = location.hash;
    const va = h.match(/^#valbum=([^&]+)$/);
    if (va) {
      const id = decodeURIComponent(va[1]);
      if (catalogs.video.albumById.has(id)) {
        state.category = "video";
        syncCategoryUI();
        renderAlbumDetail(id, false);
        return;
      }
    }
    const vi = h.match(/^#vitem=(\d+)$/);
    if (vi) {
      const item = catalogs.video.byId.get(Number(vi[1]));
      if (item) {
        state.category = "video";
        syncCategoryUI();
        renderArchive();
        openVideoPlayer(item, 0);
        return;
      }
    }
    const cm = h.match(/^#category=(photo|video)$/);
    if (cm) {
      setCategory(cm[1]);
      return;
    }
    const m = h.match(/^#album=([^&]+)(?:&photo=(\d+))?$/);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (catalogs.photo.albumById.has(id)) {
        state.category = "photo";
        syncCategoryUI();
        renderAlbumDetail(id, false);
        if (m[2]) {
          const pid = Number(m[2]);
          const photos = catalogs.photo.albumById.get(id).photoIds.map((k) => catalogs.photo.byId.get(k)).filter(Boolean);
          const idx = photos.findIndex((p) => p.id === pid);
          if (idx >= 0) openLightbox(idx, photos);
        }
        return;
      }
    }
    const pm = h.match(/^#photo=(\d+)$/);
    if (pm) {
      const p = catalogs.photo.byId.get(Number(pm[1]));
      if (p && catalogs.photo.albumById.has(p.album)) {
        state.category = "photo";
        syncCategoryUI();
        const album = catalogs.photo.albumById.get(p.album);
        const photos = album.photoIds.map((k) => catalogs.photo.byId.get(k)).filter(Boolean);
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
  detectLocalVideo();
})();
