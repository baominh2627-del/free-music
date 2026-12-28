/* Pink Tune — Passive Seekbar Hook/Most-Replayed Visual Markers */
(() => {
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function normalizeKey(title, artist) {
    const clean = str => String(str || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff\uac00-\ud7af]+/g, ' ')
      .trim();
    return `${clean(title)}::${clean(artist)}`;
  }

  const hooksState = {
    audio: null,
    catalog: null,
    loadingPromise: null,
    currentTrack: null,
    currentEntry: null,
    stages: []
  };

  function resolveEntry(track) {
    if (!track) return null;
    if (track.hookData && Array.isArray(track.hookData.m) && track.hookData.m.length) {
      return track.hookData;
    }
    const cat = hooksState.catalog;
    if (!cat || !cat.tracks) return null;
    if (cat.tracks[track.id]) return cat.tracks[track.id];
    const key = normalizeKey(track.title, track.artist);
    const mappedId = cat.byKey?.[key];
    if (mappedId && cat.tracks[mappedId]) return cat.tracks[mappedId];
    return null;
  }

  function getPrimaryMarker(entry) {
    if (!entry || !Array.isArray(entry.m) || !entry.m.length) return null;
    return entry.m.find(m => m.p === 1) || entry.m.find(m => m.k === 'hook') || entry.m[0];
  }

  function getEffectiveDuration(entry) {
    const audioDur = hooksState.audio?.duration;
    if (Number.isFinite(audioDur) && audioDur > 1) return audioDur;
    if (entry && Number.isFinite(entry.d) && entry.d > 1) return entry.d;
    return 0;
  }

  // Render purely visual marker dots (no buttons, zero pointer capture)
  function renderStageDots(stage, entry) {
    const container = stage.dotsEl;
    if (!container) return;
    container.innerHTML = '';

    const dur = getEffectiveDuration(entry);
    if (!entry || !Array.isArray(entry.m) || !entry.m.length || dur <= 0) return;

    const frag = document.createDocumentFragment();
    for (const marker of entry.m) {
      const pct = clamp(marker.t / dur, 0.03, 0.97);
      const dot = document.createElement('span');
      dot.className = 'seek-dot';
      dot.dataset.kind = marker.k || 'peak';
      dot.style.setProperty('--pct', String(pct));
      frag.appendChild(dot);
    }
    container.appendChild(frag);
  }

  function jumpToPrimaryHook() {
    const audio = hooksState.audio;
    const entry = hooksState.currentEntry;
    const primary = getPrimaryMarker(entry);
    if (!audio || !entry || !primary) return;

    const dur = getEffectiveDuration(entry);
    const targetSec = dur > 1 ? clamp(primary.t, 0, Math.max(0, dur - 0.5)) : Math.max(0, primary.t);

    const applySeek = () => {
      const realDur = Number.isFinite(audio.duration) && audio.duration > 1 ? audio.duration : dur;
      const safeTarget = realDur > 1 ? clamp(targetSec, 0, Math.max(0, realDur - 0.5)) : targetSec;
      audio.currentTime = safeTarget;
      audio.play().catch(() => {});
      syncAllProgress(safeTarget, realDur || dur);
    };

    if (audio.readyState >= 1 && Number.isFinite(audio.duration) && audio.duration > 0) {
      applySeek();
    } else {
      audio.addEventListener('loadedmetadata', applySeek, { once: true });
      audio.play().catch(() => {});
    }
  }

  function updateHookButtons(entry, currentTime) {
    const primary = getPrimaryMarker(entry);
    const fullBar = document.getElementById('full-hook-bar');
    const fullBtn = document.getElementById('full-hook-btn');
    const fullTime = document.getElementById('full-hook-time');
    const miniBtn = document.getElementById('mini-hook-btn');
    const nowPlaying = document.getElementById('now-playing-screen');

    const hasHooks = Boolean(entry && primary);
    if (nowPlaying) nowPlaying.classList.toggle('has-hooks', hasHooks);
    if (fullBar) fullBar.hidden = !hasHooks;
    if (miniBtn) miniBtn.hidden = !hasHooks;

    if (!hasHooks) return;

    const primaryStr = formatTime(primary.t);
    const inHook = Number.isFinite(currentTime) && currentTime >= primary.t - 1 && currentTime <= primary.t + 18;
    if (fullTime) fullTime.textContent = primaryStr;
    if (fullBtn) {
      fullBtn.classList.toggle('is-in-hook', inHook);
      fullBtn.setAttribute('aria-label', `Nghe Hook chính tại ${primaryStr}`);
      fullBtn.title = `${primary.l || 'Hook chính'}${primary.s ? ` · ${primary.s}` : ''} (${primaryStr})`;
    }
    if (miniBtn) {
      miniBtn.classList.toggle('is-in-hook', inHook);
      miniBtn.title = `Nghe Hook chính (${primaryStr})`;
    }
  }

  function syncAllProgress(currentTime, duration) {
    const entry = hooksState.currentEntry;
    const dur = Number.isFinite(duration) && duration > 0 ? duration : getEffectiveDuration(entry);
    const pct = dur > 0 ? clamp((Number(currentTime) || 0) / dur, 0, 1) : 0;

    let activeIdx = -1;
    if (entry && Array.isArray(entry.m) && dur > 0) {
      for (let i = 0; i < entry.m.length; i++) {
        if (Math.abs((Number(currentTime) || 0) - entry.m[i].t) <= 4.2) {
          activeIdx = i;
          break;
        }
      }
    }

    for (const stage of hooksState.stages) {
      stage.root.style.setProperty('--progress', `${(pct * 100).toFixed(2)}%`);
      if (stage.dotsEl && entry && Array.isArray(entry.m)) {
        const trackW = stage.root.clientWidth || 300;
        const children = stage.dotsEl.children;
        for (let i = 0; i < children.length; i++) {
          const dot = children[i];
          dot.classList.toggle('is-active', i === activeIdx);
          const dotPct = Number(dot.style.getPropertyValue('--pct') || 0);
          dot.classList.toggle('is-near-thumb', Math.abs(dotPct - pct) * trackW < 12);
        }
      }
    }

    updateHookButtons(entry, currentTime);
  }

  function renderCurrentTrack() {
    const entry = resolveEntry(hooksState.currentTrack);
    hooksState.currentEntry = entry;
    const dur = getEffectiveDuration(entry);

    const hasHooks = Boolean(entry && Array.isArray(entry.m) && entry.m.length && dur > 0);
    for (const stage of hooksState.stages) {
      stage.root.classList.toggle('has-hooks', hasHooks);
      if (hasHooks) {
        renderStageDots(stage, entry);
      } else if (stage.dotsEl) {
        stage.dotsEl.innerHTML = '';
      }
    }

    syncAllProgress(hooksState.audio?.currentTime || 0, dur);
  }

  async function loadCatalog() {
    if (hooksState.catalog) return hooksState.catalog;
    if (hooksState.loadingPromise) return hooksState.loadingPromise;
    hooksState.loadingPromise = fetch('./track-hooks.json', { cache: 'default' })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data && typeof data === 'object' && data.tracks) {
          hooksState.catalog = data;
          if (hooksState.currentTrack) renderCurrentTrack();
        }
        return hooksState.catalog;
      })
      .catch(() => null);
    return hooksState.loadingPromise;
  }

  function bindStage(kind, rootId, inputId, dotsId) {
    const root = document.getElementById(rootId);
    const inputEl = document.getElementById(inputId);
    const dotsEl = document.getElementById(dotsId);
    if (!root || !inputEl) return null;

    inputEl.addEventListener('input', () => {
      const pct = clamp(Number(inputEl.value || 0) / 1000, 0, 1);
      const dur = getEffectiveDuration(hooksState.currentEntry);
      syncAllProgress(pct * dur, dur);
    });

    return { kind, root, inputEl, dotsEl };
  }

  let initialized = false;
  function init({ audio }) {
    if (initialized) return;
    initialized = true;
    hooksState.audio = audio;

    const fullStage = bindStage('full', 'full-seek-stage', 'full-seek', 'full-seek-dots');
    const miniStage = bindStage('mini', 'mini-seek-stage', 'seek-bar', 'mini-seek-dots');
    hooksState.stages = [fullStage, miniStage].filter(Boolean);

    document.getElementById('full-hook-btn')?.addEventListener('click', jumpToPrimaryHook);
    document.getElementById('mini-hook-btn')?.addEventListener('click', jumpToPrimaryHook);

    audio.addEventListener('loadedmetadata', () => {
      if (hooksState.currentTrack) renderCurrentTrack();
    });

    void loadCatalog();
  }

  function setTrack(track) {
    const prevId = hooksState.currentTrack?.id || null;
    const nextId = track?.id || null;
    hooksState.currentTrack = track || null;
    if (prevId !== nextId || !hooksState.currentEntry) {
      renderCurrentTrack();
    } else {
      syncAllProgress(hooksState.audio?.currentTime || 0, hooksState.audio?.duration || 0);
    }
  }

  function refreshLayout() {
    if (!hooksState.currentEntry) return;
    requestAnimationFrame(() => {
      syncAllProgress(hooksState.audio?.currentTime || 0, hooksState.audio?.duration || 0);
    });
  }

  window.PinkTuneHooks = {
    init,
    setTrack,
    syncProgress: syncAllProgress,
    refreshLayout,
    jumpToPrimaryHook,
    getTrackHooks: resolveEntry
  };
})();
