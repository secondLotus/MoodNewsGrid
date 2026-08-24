/* ============================================================
   News Mood — frontend SPA (no build step, no dependencies)

   Works with the EXISTING backend API:
     GET  /api/news?limit&offset      — news grid + pagination meta
     GET  /api/news/:id               — article + existing rewrites + fact ledger
     POST /api/news/:id/rewrite       — lazy rewrite generation, body: { mood }
     POST /api/ingest                 — fetch real news from RSS (empty state)

   Routing is hash-based (#/, #/news/:id), so no server routes are affected.
   ============================================================ */

(function () {
  'use strict';

  /* ================= constants ================= */

  const MOODS = ['neutral', 'happy', 'sad', 'ironic', 'optimistic'];
  const MOOD_LABELS = {
    neutral: 'Neutral',
    happy: 'Happy',
    sad: 'Sad',
    ironic: 'Ironic',
    optimistic: 'Optimistic'
  };
  const FACT_LABELS = {
    people: 'People',
    organizations: 'Organizations',
    locations: 'Locations',
    dates: 'Dates',
    numbers: 'Numbers',
    percentages: 'Percentages',
    money: 'Money',
    quotes: 'Quotes',
    events: 'Events'
  };
  const MOOD_STORAGE_KEY = 'news-mood:selected-mood';
  const PAGE_LIMIT = 24;
  const LIST_TIMEOUT_MS = 20000;
  const INGEST_TIMEOUT_MS = 120000;
  const REWRITE_TIMEOUT_MS = 180000;
  const PREVIEW_LENGTH = 170;

  /* ================= dom refs ================= */

  const mainEl = document.getElementById('main-content');
  const liveEl = document.getElementById('live-region');
  const moodSwitcherEl = document.querySelector('.mood-switcher');

  /* ================= state ================= */

  const state = {
    mood: loadSavedMood(),
    news: [],
    total: 0,
    listStatus: 'idle', // idle | loading | loading-more | ready | error
    listError: null,
    loadMoreError: null,
    ingestRunning: false,
    detailCache: {},   // newsId -> full detail object
    rewriteCache: {},  // newsId:mood -> rewrite object
    inFlight: {},      // newsId:mood -> Promise (dedupe of repeated requests)
    detailSession: 0   // guards against stale async responses
  };

  /* ================= small utils ================= */

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value).replace(
      /[&<>"']/g,
      (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])
    );
  }

  function safeUrl(url) {
    if (typeof url !== 'string') return null;
    const trimmed = url.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
  }

  function parseDate(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  let dateFormatter = null;
  let dateTimeFormatter = null;
  try {
    dateFormatter = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric' });
    dateTimeFormatter = new Intl.DateTimeFormat('en', {
      year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
    });
  } catch (e) {
    dateFormatter = null;
    dateTimeFormatter = null;
  }

  function formatDate(iso) {
    const d = parseDate(iso);
    if (!d) return '';
    return dateFormatter ? dateFormatter.format(d) : d.toDateString();
  }

  function formatDateTime(iso) {
    const d = parseDate(iso);
    if (!d) return '';
    return dateTimeFormatter ? dateTimeFormatter.format(d) : d.toLocaleString();
  }

  function previewOf(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    if (clean.length <= PREVIEW_LENGTH) return clean;
    const cut = clean.slice(0, PREVIEW_LENGTH);
    const lastSpace = cut.lastIndexOf(' ');
    return (lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trim() + '…';
  }

  function announce(message) {
    if (liveEl) liveEl.textContent = message;
  }

  /* ================= api layer ================= */

  function apiFetch(path, options, timeoutMs) {
    options = options || {};
    let controller = null;
    let timer = null;
    if (typeof AbortController !== 'undefined' && timeoutMs) {
      controller = new AbortController();
      timer = setTimeout(() => controller.abort(), timeoutMs);
    }
    const fetchOptions = {
      method: options.method || 'GET',
      headers: { Accept: 'application/json' }
    };
    if (options.body !== undefined) {
      fetchOptions.headers['Content-Type'] = 'application/json';
      fetchOptions.body = options.body;
    }
    if (controller) fetchOptions.signal = controller.signal;

    return fetch(path, fetchOptions)
      .then((response) => {
        if (timer) clearTimeout(timer);
        if (!response.ok) {
          return response.text().then((text) => {
            let message = 'Request failed with status ' + response.status;
            try {
              const parsed = JSON.parse(text);
              if (parsed && typeof parsed.error === 'string' && parsed.error) message = parsed.error;
            } catch (e) { /* keep default message */ }
            const error = new Error(message);
            error.status = response.status;
            throw error;
          });
        }
        return response.json();
      })
      .catch((error) => {
        if (timer) clearTimeout(timer);
        if (error && error.name === 'AbortError') {
          throw new Error('The request took too long and was cancelled. Please try again.');
        }
        if (error instanceof TypeError) {
          throw new Error('Network error: the server is unreachable. Make sure the backend is running.');
        }
        throw error;
      });
  }

  /* ================= mood handling ================= */

  function loadSavedMood() {
    try {
      const saved = window.localStorage.getItem(MOOD_STORAGE_KEY);
      if (saved && MOODS.indexOf(saved) !== -1) return saved;
    } catch (e) { /* storage unavailable */ }
    return 'neutral';
  }

  function persistMood(mood) {
    try {
      window.localStorage.setItem(MOOD_STORAGE_KEY, mood);
    } catch (e) { /* storage unavailable */ }
  }

  function applyMood(mood, options) {
    state.mood = mood;
    persistMood(mood);
    document.body.setAttribute('data-mood', mood);
    const inputs = document.querySelectorAll('input[name="mood"]');
    for (let i = 0; i < inputs.length; i += 1) {
      inputs[i].checked = inputs[i].value === mood;
    }
    if (!options || !options.silent) {
      announce('Reading mood set to ' + MOOD_LABELS[mood]);
    }
  }

  /* ================= rewrite cache / requests ================= */

  function rewriteKey(id, mood) {
    return id + ':' + mood;
  }

  function cacheRewritesFromDetail(detail) {
    const rewrites = (detail && detail.rewrites) || [];
    for (let i = 0; i < rewrites.length; i += 1) {
      const rw = rewrites[i];
      if (rw && rw.mood) state.rewriteCache[rewriteKey(detail.id, rw.mood)] = rw;
    }
  }

  function requestRewrite(id, mood) {
    const key = rewriteKey(id, mood);
    if (state.rewriteCache[key]) return Promise.resolve(state.rewriteCache[key]);
    if (state.inFlight[key]) return state.inFlight[key];

    const promise = apiFetch(
      '/api/news/' + encodeURIComponent(id) + '/rewrite',
      { method: 'POST', body: JSON.stringify({ mood }) },
      REWRITE_TIMEOUT_MS
    )
      .then((rewrite) => {
        state.rewriteCache[key] = rewrite;
        delete state.inFlight[key];
        return rewrite;
      })
      .catch((error) => {
        delete state.inFlight[key];
        throw error;
      });

    state.inFlight[key] = promise;
    return promise;
  }

  /* ================= routing ================= */

  function parseRoute() {
    const hash = window.location.hash || '#/';
    const match = hash.match(/^#\/news\/([^/?#]+)/);
    if (match) {
      try {
        return { name: 'detail', id: decodeURIComponent(match[1]) };
      } catch (e) {
        return { name: 'detail', id: match[1] };
      }
    }
    return { name: 'home' };
  }

  function render() {
    const route = parseRoute();
    if (route.name === 'detail') {
      renderDetail(route.id);
    } else {
      if (state.listStatus === 'idle') loadNewsList();
      else paintHome();
    }
    window.scrollTo({ top: 0 });
  }

  /* ================= news list ================= */

  function loadNewsList() {
    state.listStatus = 'loading';
    state.listError = null;
    state.loadMoreError = null;
    paintHome();
    apiFetch('/api/news?limit=' + PAGE_LIMIT + '&offset=0', {}, LIST_TIMEOUT_MS)
      .then((payload) => {
        state.news = payload.data || [];
        state.total = (payload.meta && payload.meta.total) || state.news.length;
        state.listStatus = 'ready';
        paintHomeIfCurrent();
      })
      .catch((error) => {
        state.listStatus = 'error';
        state.listError = error.message;
        paintHomeIfCurrent();
      });
  }

  function loadMoreNews() {
    if (state.listStatus !== 'ready' || state.news.length >= state.total) return;
    state.listStatus = 'loading-more';
    state.loadMoreError = null;
    paintListRegion();
    apiFetch('/api/news?limit=' + PAGE_LIMIT + '&offset=' + state.news.length, {}, LIST_TIMEOUT_MS)
      .then((payload) => {
        const items = payload.data || [];
        const existing = {};
        state.news.forEach((n) => { existing[n.id] = true; });
        items.forEach((n) => {
          if (!existing[n.id]) state.news.push(n);
        });
        state.total = (payload.meta && payload.meta.total) || state.total;
        state.listStatus = 'ready';
        paintListRegion();
      })
      .catch((error) => {
        state.listStatus = 'ready';
        state.loadMoreError = error.message;
        paintListRegion();
      });
  }

  function runIngest() {
    if (state.ingestRunning) return;
    state.ingestRunning = true;
    paintHome();
    announce('Fetching news from RSS sources…');
    apiFetch('/api/ingest', { method: 'POST' }, INGEST_TIMEOUT_MS)
      .then((result) => {
        state.ingestRunning = false;
        announce('Done. ' + result.totalInserted + ' new articles added.');
        loadNewsList();
      })
      .catch((error) => {
        state.ingestRunning = false;
        paintHome();
        const box = document.getElementById('ingest-error');
        if (box) {
          box.innerHTML = '<div class="error-box error-box--inline" role="alert">' +
            escapeHtml(error.message) + '</div>';
        }
      });
  }

  function paintHomeIfCurrent() {
    if (parseRoute().name === 'home') paintHome();
  }

  function paintHome() {
    mainEl.innerHTML =
      '<div class="results-line" id="results-line">' + resultsLineHtml() + '</div>' +
      '<div id="list-region">' + listRegionHtml() + '</div>';
  }

  function paintListRegion() {
    const region = document.getElementById('list-region');
    if (region) region.innerHTML = listRegionHtml();
    const line = document.getElementById('results-line');
    if (line) line.innerHTML = resultsLineHtml();
  }

  function resultsLineHtml() {
    if (state.listStatus === 'loading' || state.listStatus === 'idle') return 'Loading news…';
    if (state.listStatus === 'error' || state.news.length === 0) return '';
    return state.news.length + ' of ' + state.total + ' articles · mood: <strong>' +
      MOOD_LABELS[state.mood] + '</strong>';
  }

  function listRegionHtml() {
    if (state.listStatus === 'idle' || state.listStatus === 'loading') {
      return '<div class="news-grid" aria-busy="true">' + skeletonCardHtml().repeat(8) + '</div>';
    }
    if (state.listStatus === 'error') {
      return errorPanelHtml('Could not load the news feed', state.listError, 'Try again', 'retry-list');
    }
    if (state.news.length === 0) return emptyPanelHtml();
    return '<div class="news-grid">' + state.news.map(cardHtml).join('') + '</div>' + loadMoreHtml();
  }

  function cardHtml(item) {
    const title = escapeHtml(item.title || 'Untitled');
    const initial = escapeHtml(((item.title || 'N').trim().charAt(0) || 'N').toUpperCase());
    const imageUrl = safeUrl(item.imageUrl);
    const media = imageUrl
      ? '<img class="card-img" src="' + escapeHtml(imageUrl) + '" alt="" loading="lazy" data-initial="' + initial + '" />'
      : '<div class="card-media-placeholder" aria-hidden="true">' + initial + '</div>';
    const preview = previewOf(item.originalText);
    const rewritesReady = item._count && item._count.rewrites ? item._count.rewrites : 0;
    const readyNote = rewritesReady > 0
      ? '<span class="ready-note">' + rewritesReady + ' mood' + (rewritesReady === 1 ? '' : 's') + ' ready</span>'
      : '';

    return (
      '<article class="card">' +
        '<a class="card-link" href="#/news/' + encodeURIComponent(item.id) + '" aria-label="Read: ' + title + '">' +
          '<div class="card-media">' + media + '</div>' +
          '<div class="card-body">' +
            '<div class="card-meta">' +
              '<span class="card-source">' + escapeHtml(item.sourceName || 'Unknown source') + '</span>' +
              '<time datetime="' + escapeHtml(item.publishedAt || '') + '">' + formatDate(item.publishedAt) + '</time>' +
            '</div>' +
            '<h3 class="card-title">' + title + '</h3>' +
            (preview ? '<p class="card-preview">' + escapeHtml(preview) + '</p>' : '') +
            '<div class="card-footer">' +
              '<span class="mood-tag">' + MOOD_LABELS[state.mood] + ' mood</span>' +
              '<span class="card-footer-right">' + readyNote +
                '<span class="card-read" aria-hidden="true">Read →</span>' +
              '</span>' +
            '</div>' +
          '</div>' +
        '</a>' +
      '</article>'
    );
  }

  function skeletonCardHtml() {
    return (
      '<div class="skeleton-card" aria-hidden="true">' +
        '<div class="skeleton skeleton-media"></div>' +
        '<div class="skeleton-body">' +
          '<div class="skeleton" style="height:11px;width:55%"></div>' +
          '<div class="skeleton" style="height:18px;width:96%"></div>' +
          '<div class="skeleton" style="height:18px;width:78%"></div>' +
          '<div class="skeleton" style="height:12px;width:100%"></div>' +
          '<div class="skeleton" style="height:12px;width:88%"></div>' +
          '<div class="skeleton" style="height:12px;width:40%"></div>' +
        '</div>' +
      '</div>'
    );
  }

  function loadMoreHtml() {
    if (state.news.length >= state.total) return '';
    if (state.listStatus === 'loading-more') {
      return '<div class="load-more-row">' +
        '<button type="button" class="btn" disabled>' +
          '<span class="spinner spinner--small" aria-hidden="true"></span> Loading…' +
        '</button></div>';
    }
    const errorBox = state.loadMoreError
      ? '<div class="error-box error-box--inline" role="alert">' + escapeHtml(state.loadMoreError) + '</div>'
      : '';
    return '<div class="load-more-row">' + errorBox +
      '<button type="button" class="btn btn--ghost" data-action="load-more">Load more articles</button>' +
      '</div>';
  }

  function emptyPanelHtml() {
    return (
      '<div class="state-panel">' +
        '<p class="state-emoji" aria-hidden="true">📭</p>' +
        '<h2>No news yet</h2>' +
        '<p>The database is empty. Fetch the latest real articles from the configured RSS sources.</p>' +
        '<button type="button" class="btn" data-action="ingest"' + (state.ingestRunning ? ' disabled' : '') + '>' +
          (state.ingestRunning ? 'Fetching feeds…' : 'Fetch news from sources') +
        '</button>' +
        '<div id="ingest-error"></div>' +
      '</div>'
    );
  }

  function errorPanelHtml(title, message, actionLabel, action) {
    return (
      '<div class="state-panel" role="alert">' +
        '<p class="state-emoji" aria-hidden="true">⚠️</p>' +
        '<h2>' + escapeHtml(title) + '</h2>' +
        (message ? '<p>' + escapeHtml(message) + '</p>' : '') +
        (action ? '<button type="button" class="btn" data-action="' + action + '">' + escapeHtml(actionLabel || 'Try again') + '</button>' : '') +
      '</div>'
    );
  }

  /* ================= detail view ================= */

  function renderDetail(id) {
    state.detailSession += 1;
    const session = state.detailSession;
    const cached = state.detailCache[id];
    if (cached) {
      paintDetail(cached);
      showRewrite(id, state.mood);
      return;
    }
    mainEl.innerHTML = detailSkeletonHtml();
    apiFetch('/api/news/' + encodeURIComponent(id), {}, LIST_TIMEOUT_MS)
      .then((detail) => {
        if (session !== state.detailSession) return;
        state.detailCache[id] = detail;
        cacheRewritesFromDetail(detail);
        paintDetail(detail);
        showRewrite(id, state.mood);
      })
      .catch((error) => {
        if (session !== state.detailSession) return;
        if (error.status === 404) {
          mainEl.innerHTML = notFoundHtml();
        } else {
          mainEl.innerHTML = detailErrorHtml(error.message);
        }
      });
  }

  function paintDetail(detail) {
    const sourceHref = safeUrl(detail.sourceUrl);
    const facts = groupFacts(detail.facts || []);
    mainEl.innerHTML =
      '<article class="detail" aria-labelledby="detail-title">' +
        '<a class="detail-back" href="#/">← Back to all news</a>' +
        '<header class="detail-header">' +
          '<span class="mood-tag mood-tag--large" id="detail-mood-tag">' + MOOD_LABELS[state.mood] + ' mood</span>' +
          '<h1 class="detail-title" id="detail-title">' + escapeHtml(detail.title || 'Untitled') + '</h1>' +
          '<div class="detail-meta">' +
            '<span class="card-source">' + escapeHtml(detail.sourceName || 'Unknown source') + '</span>' +
            '<time datetime="' + escapeHtml(detail.publishedAt || '') + '">' + formatDateTime(detail.publishedAt) + '</time>' +
          '</div>' +
        '</header>' +
        '<div class="detail-columns">' +
          '<section class="pane pane--original" aria-label="Original article">' +
            '<div class="pane-header"><span class="pane-label">Original</span></div>' +
            '<div class="pane-body">' +
              (detail.originalText
                ? escapeHtml(detail.originalText)
                : '<p class="pane-empty">The source feed did not provide the article text.</p>') +
            '</div>' +
          '</section>' +
          '<section class="pane pane--rewritten" aria-label="Rewritten article">' +
            '<div class="pane-header"><span class="pane-label" id="rewritten-pane-label">Rewritten · ' + MOOD_LABELS[state.mood] + '</span></div>' +
            '<div class="pane-body" id="rewritten-content">' + rewriteLoadingHtml(state.mood, false) + '</div>' +
          '</section>' +
        '</div>' +
        '<div class="source-row">' +
          '<span>Source: <strong>' + escapeHtml(detail.sourceName || 'Unknown') + '</strong></span>' +
          (sourceHref
            ? '<a class="source-link" href="' + escapeHtml(sourceHref) + '" target="_blank" rel="noopener noreferrer">Open original article ↗</a>'
            : '<span class="source-link-muted">No external link available</span>') +
        '</div>' +
        factLedgerHtml(facts) +
      '</article>';
  }

  function groupFacts(facts) {
    const groups = {};
    for (let i = 0; i < facts.length; i += 1) {
      const fact = facts[i];
      if (!fact || !fact.category) continue;
      if (!groups[fact.category]) groups[fact.category] = [];
      if (groups[fact.category].indexOf(fact.value) === -1) groups[fact.category].push(fact.value);
    }
    return groups;
  }

  function factLedgerHtml(groups) {
    const order = ['people', 'organizations', 'locations', 'dates', 'numbers', 'percentages', 'money', 'quotes', 'events'];
    const blocks = [];
    for (let i = 0; i < order.length; i += 1) {
      const key = order[i];
      const values = groups[key];
      if (!values || values.length === 0) continue;
      blocks.push(
        '<div class="fact-group">' +
          '<h4>' + (FACT_LABELS[key] || key) + '</h4>' +
          '<div class="chips">' + values.map((v) => '<span class="chip">' + escapeHtml(v) + '</span>').join('') + '</div>' +
        '</div>'
      );
    }
    if (blocks.length === 0) return '';
    return (
      '<details class="fact-ledger">' +
        '<summary>Fact ledger — facts the rewrite must preserve</summary>' +
        blocks.join('') +
      '</details>'
    );
  }

  function detailSkeletonHtml() {
    return (
      '<div class="detail-skeleton" aria-busy="true" aria-label="Loading article">' +
        '<div class="skeleton" style="height:14px;width:150px;margin-bottom:18px"></div>' +
        '<div class="skeleton" style="height:30px;width:70%;margin-bottom:10px"></div>' +
        '<div class="skeleton" style="height:14px;width:35%;margin-bottom:26px"></div>' +
        '<div class="detail-columns">' +
          '<div class="pane"><div class="pane-body">' + skeletonLinesHtml() + '</div></div>' +
          '<div class="pane"><div class="pane-body">' + skeletonLinesHtml() + '</div></div>' +
        '</div>' +
      '</div>'
    );
  }

  function skeletonLinesHtml() {
    const widths = [98, 92, 96, 88, 95, 60];
    let out = '';
    for (let i = 0; i < widths.length; i += 1) {
      out += '<div class="skeleton" style="height:13px;width:' + widths[i] + '%;margin-bottom:12px"></div>';
    }
    return out;
  }

  function notFoundHtml() {
    return (
      '<div class="state-panel" role="alert">' +
        '<p class="state-emoji" aria-hidden="true">🔍</p>' +
        '<h2>Article not found</h2>' +
        '<p>This article does not exist or was removed from the database.</p>' +
        '<a class="btn" href="#/">Back to the news feed</a>' +
      '</div>'
    );
  }

  function detailErrorHtml(message) {
    return (
      '<div class="state-panel" role="alert">' +
        '<p class="state-emoji" aria-hidden="true">⚠️</p>' +
        '<h2>Could not load this article</h2>' +
        '<p>' + escapeHtml(message || 'Unknown error') + '</p>' +
        '<button type="button" class="btn" data-action="retry-detail">Try again</button>' +
        '<a class="btn btn--ghost" href="#/">Back to the news feed</a>' +
      '</div>'
    );
  }

  /* ================= rewrite pane ================= */

  function showRewrite(id, mood) {
    const key = rewriteKey(id, mood);

    if (state.rewriteCache[key]) {
      paintRewritePane(id, mood, rewriteResultHtml(state.rewriteCache[key]));
      return;
    }

    if (state.inFlight[key]) {
      paintRewritePane(id, mood, rewriteLoadingHtml(mood, false));
      state.inFlight[key]
        .then((rw) => paintRewritePane(id, mood, rewriteResultHtml(rw)))
        .catch((error) => paintRewritePane(id, mood, rewriteErrorHtml(mood, error.message)));
      return;
    }

    paintRewritePane(id, mood, rewriteLoadingHtml(mood, true));
    announce('Generating the ' + MOOD_LABELS[mood] + ' version. The AI rewrites the article and every fact is checked…');
    requestRewrite(id, mood)
      .then((rw) => {
        paintRewritePane(id, mood, rewriteResultHtml(rw));
        const verified = String(rw.verificationStatus || '').toUpperCase() === 'VERIFIED';
        announce(verified
          ? 'Rewrite is ready and fact-verified.'
          : 'Rewrite is ready, but it could not be fully verified.');
      })
      .catch((error) => {
        paintRewritePane(id, mood, rewriteErrorHtml(mood, error.message));
        announce('Rewrite generation failed.');
      });
  }

  function paintRewritePane(id, mood, html) {
    const route = parseRoute();
    if (route.name !== 'detail' || route.id !== id || state.mood !== mood) return;
    const pane = document.getElementById('rewritten-content');
    if (pane) pane.innerHTML = html;
  }

  function rewriteLoadingHtml(mood, generating) {
    const label = (MOOD_LABELS[mood] || mood).toLowerCase();
    const text = generating
      ? 'Generating the ' + label + ' version… The model rewrites the article and every fact is checked against the original.'
      : 'Loading the ' + label + ' version…';
    return (
      '<div class="gen-status" role="status">' +
        '<span class="spinner" aria-hidden="true"></span>' +
        '<span>' + escapeHtml(text) + '</span>' +
      '</div>' +
      '<div aria-hidden="true">' + skeletonLinesHtml() + '</div>'
    );
  }

  function rewriteResultHtml(rewrite) {
  return '<div class="pane-text">' + escapeHtml(rewrite.rewrittenText || '') + '</div>';
}

  function rewriteErrorHtml(mood, message) {
    return (
      '<div class="error-box" role="alert">' +
        '<p class="error-title">Could not generate the ' + escapeHtml(MOOD_LABELS[mood] || '') + ' version.</p>' +
        '<p class="error-message">' + escapeHtml(message || 'Unknown error') + '</p>' +
        '<button type="button" class="btn btn--small" data-action="retry-rewrite">Try again</button>' +
      '</div>'
    );
  }

  function updateDetailMoodUi() {
    const tag = document.getElementById('detail-mood-tag');
    if (tag) tag.textContent = MOOD_LABELS[state.mood] + ' mood';
    const label = document.getElementById('rewritten-pane-label');
    if (label) label.textContent = 'Rewritten · ' + MOOD_LABELS[state.mood];
  }

  /* ================= events ================= */

  function bindEvents() {
    window.addEventListener('hashchange', render);

    moodSwitcherEl.addEventListener('change', (event) => {
      const value = event.target && event.target.value;
      if (!value || MOODS.indexOf(value) === -1 || value === state.mood) return;
      applyMood(value);
      const route = parseRoute();
      if (route.name === 'home') {
        paintHome();
      } else {
        updateDetailMoodUi();
        showRewrite(route.id, state.mood);
      }
    });

    document.addEventListener('click', (event) => {
      const actionEl = event.target.closest ? event.target.closest('[data-action]') : null;
      if (!actionEl) return;
      const action = actionEl.getAttribute('data-action');
      const route = parseRoute();
      if (action === 'retry-list') {
        loadNewsList();
      } else if (action === 'load-more') {
        loadMoreNews();
      } else if (action === 'ingest') {
        runIngest();
      } else if (action === 'retry-detail') {
        if (route.name === 'detail') renderDetail(route.id);
      } else if (action === 'retry-rewrite') {
        if (route.name === 'detail') showRewrite(route.id, state.mood);
      }
    });

    // Image errors do not bubble — listen in capture phase and swap in a placeholder.
    mainEl.addEventListener('error', (event) => {
      const img = event.target;
      if (!img || img.tagName !== 'IMG' || !img.classList.contains('card-img')) return;
      const placeholder = document.createElement('div');
      placeholder.className = 'card-media-placeholder';
      placeholder.setAttribute('aria-hidden', 'true');
      placeholder.textContent = img.getAttribute('data-initial') || 'N';
      img.replaceWith(placeholder);
    }, true);
  }

  /* ================= init ================= */

  function init() {
    applyMood(state.mood, { silent: true });
    bindEvents();
    render();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();