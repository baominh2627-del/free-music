/* Pink Tune — Seekbar Heatmap, Hook Dots & Anti-Misclick Engine */
(() => {
  const KIND_META = {
    hook: { icon: '⚡', fallbackLabel: 'Hook chính' },
    hot: { icon: '🔥', fallbackLabel: 'Nghe nhiều nhất' },
    drop: { icon: '⚡', fallbackLabel: 'Drop bùng nổ' },
    chorus: { icon: '♫', fallbackLabel: 'Điệp khúc' },
    peak: { icon: '✦', fallbackLabel: 'Cao trào' }
  };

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

  // Smooth SVG Catmull-Rom spline path for the pastel heatmap wave
  function buildHeatmapPaths(values, width, height) {
    if (!Array.isArray(values) || values.length < 2) return null;
    const n = values.length;
    const padTop = 2.5;
    const usableH = Math.max(4, height - padTop - 1);
    const pts = values.map((raw, i) => {
      const norm = clamp(Number(raw) || 0, 0, 100) / 100;
      return {
        x: (i / (n - 1)) * width,
        y: height - norm * usableH
      };
    });

    let line = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
    for (let i = 0; i < n - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(n - 1, i + 2)];
      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = clamp(p1.y + (p2.y - p0.y) / 6, padTop * 0.5, height);
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = clamp(p2.y - (p3.y - p1.y) / 6, padTop * 0.5, height);
      line += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
    }
    const area = `${line} L ${width} ${height} L 0 ${height} Z`;
    return { line, area };
  }

  const hooksState = {
    audio: null,
    catalog: null,
    loadingPromise: null,
    currentTrack: null,
    currentEntry: null,
    duration: 0,
    lastScrubEndAt: 0,
    lastJumpAt: 0,
    lastJumpTarget: -1,
    activeMarkerIndex: -1,
    stages: []
  };

  function resolveEntry(track) {
    if (!track) return null;
    // Prefer DB-backed hook_data if present (optional Supabase migration), else track-hooks.json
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

  function formatMarkerLabel(marker) {
    const meta = KIND_META[marker.k] || KIND_META.peak;
    const title = marker.l || meta.fallbackLabel;
    const sub = marker.s ? ` · ${marker.s}` : '';
    return {
      icon: meta.icon,
      text: `${meta.icon} ${title}${sub}`,
      time: formatTime(marker.t),
      aria: `${title}${sub}, ${formatTime(marker.t)}`
    };
  }

  // Render SVG heatmap with a dynamic played-portion clip-path
  function renderStageHeatmap(stage, entry) {
    const svg = stage.heatmapEl;
    if (!svg) return;
    if (!entry || !Array.isArray(entry.h) || entry.h.length < 4) {
      svg.innerHTML = '';
      stage.clipRect = null;
      return;
    }
    const isMini = stage.kind === 'mini';
    const w = isMini ? 240 : 320;
    const h = isMini ? 18 : 28;
    const paths = buildHeatmapPaths(entry.h, w, h);
    if (!paths) {
      svg.innerHTML = '';
      stage.clipRect = null;
      return;
    }
    const suffix = stage.kind;
    const clipId = `pt-hm-clip-${suffix}`;
    const gradId = `pt-hm-grad-${suffix}`;
    const playedGradId = `pt-hm-played-${suffix}`;

    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.innerHTML = `
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${isMini ? '#c77096' : '#8d486a'}" stop-opacity="${isMini ? '0.28' : '0.26'}" />
          <stop offset="100%" stop-color="${isMini ? '#c77096' : '#8d486a'}" stop-opacity="0.02" />
        </linearGradient>
        <linearGradient id="${playedGradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${isMini ? '#c94c86' : '#a8336b'}" stop-opacity="${isMini ? '0.42' : '0.38'}" />
          <stop offset="100%" stop-color="${isMini ? '#c94c86' : '#a8336b'}" stop-opacity="0.04" />
        </linearGradient>
        <clipPath id="${clipId}">
          <rect class="seek-hm-clip-rect" x="0" y="0" width="0" height="${h}"></rect>
        </clipPath>
      </defs>
      <path class="seek-heatmap-area" d="${paths.area}" fill="url(#${gradId})"></path>
      <path class="seek-heatmap-stroke" d="${paths.line}"></path>
      <g clip-path="url(#${clipId})">
        <path class="seek-heatmap-played" d="${paths.area}" fill="url(#${playedGradId})"></path>
        <path class="seek-heatmap-stroke-played" d="${paths.line}"></path>
      </g>
    `;
    stage.clipRect = svg.querySelector('.seek-hm-clip-rect');
    stage.svgWidth = w;
  }

  // Clamp floating callout horizontally inside the stage so it never clips off 320px screens
  function positionCallout(stage, pct) {
    const el = stage.calloutEl;
    if (!el) return;
    const stageWidth = stage.root.clientWidth || 300;
    const pillWidth = el.offsetWidth || 210;
    const half = pillWidth / 2;
    const margin = 6;
    const rawX = stageWidth * clamp(pct, 0.03, 0.97);
    const clampedX = clamp(rawX, half + margin, Math.max(half + margin, stageWidth - half - margin));
    el.style.setProperty('--callout-left', `${clampedX.toFixed(1)}px`);
  }

  function hideCallout(stage) {
    clearTimeout(stage.calloutTimer);
    stage.calloutTimer = null;
    if (!stage.calloutEl) return;
    stage.calloutEl.classList.remove('is-visible', 'has-undo');
    stage.calloutEl.hidden = true;
    stage.calloutPinned = false;
  }

  function showCallout(stage, marker, { pct, undoTime = null, durationMs = 2600, persistent = false } = {}) {
    const el = stage.calloutEl;
    if (!el || !marker) return;
    clearTimeout(stage.calloutTimer);
    stage.calloutTimer = null;

    const info = formatMarkerLabel(marker);
    el.innerHTML = '';

    const textSpan = document.createElement('span');
    textSpan.className = 'seek-callout-text';
    textSpan.textContent = info.text;

    const timeSpan = document.createElement('span');
    timeSpan.className = 'seek-callout-time';
    timeSpan.textContent = `· ${info.time}`;

    el.append(textSpan, timeSpan);

    const hasUndo = Number.isFinite(undoTime) && Math.abs(undoTime - marker.t) >= 4;
    if (hasUndo) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'seek-callout-undo';
      undoBtn.textContent = `↩ ${formatTime(undoTime)}`;
      undoBtn.setAttribute('aria-label', `Quay lại vị trí cũ ${formatTime(undoTime)}`);
      undoBtn.addEventListener('click', e => {
        e.stopPropagation();
        const audio = hooksState.audio;
        if (audio && Number.isFinite(audio.duration)) {
          audio.currentTime = clamp(undoTime, 0, Math.max(0, audio.duration - 0.25));
          syncAllProgress(audio.currentTime, audio.duration);
        }
        hideCallout(stage);
      });
      el.append(undoBtn);
    }

    el.classList.toggle('has-undo', hasUndo);
    el.hidden = false;
    positionCallout(stage, pct);
    // Double RAF ensures smooth entrance even right after un-hiding
    requestAnimationFrame(() => {
      positionCallout(stage, pct);
      el.classList.add('is-visible');
    });

    stage.calloutPinned = !persistent;
    if (!persistent) {
      const holdMs = hasUndo ? Math.max(durationMs, 3500) : durationMs;
      stage.calloutTimer = setTimeout(() => {
        if (stage.calloutHovered) return;
        hideCallout(stage);
      }, holdMs);
    }
  }

  // Jump cleanly to a marker, start playing, trigger feedback & 1-tap Undo safety net
  function jumpToMarker(marker, sourceStage, { fromButton = false } = {}) {
    const audio = hooksState.audio;
    const entry = hooksState.currentEntry;
    if (!audio || !entry || !marker) return;

    const now = Date.now();
    // Anti-misclick Layer 4: Rapid duplicate tap debounce
    if (!fromButton && now - hooksState.lastJumpAt < 340 && Math.abs(hooksState.lastJumpTarget - marker.t) < 1) {
      return;
    }
    hooksState.lastJumpAt = now;
    hooksState.lastJumpTarget = marker.t;

    const dur = getEffectiveDuration(entry);
    const prevTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const targetSec = dur > 1 ? clamp(marker.t, 0, Math.max(0, dur - 0.5)) : Math.max(0, marker.t);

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

    // Subtle haptic cue on mobile devices
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try { navigator.vibrate(10); } catch {}
    }

    const pct = dur > 0 ? clamp(targetSec / dur, 0.03, 0.97) : 0.3;

    // Pulse the jumped dot and show the floating callout with ↩ Undo
    for (const stage of hooksState.stages) {
      if (stage.root.offsetParent === null) continue; // only animate visible stage
      const idx = entry.m.indexOf(marker);
      const dotEl = stage.dotsEl?.children?.[idx];
      if (dotEl) {
        dotEl.classList.remove('is-jumped');
        void dotEl.offsetWidth;
        dotEl.classList.add('is-jumped');
      }
      if (!sourceStage || stage === sourceStage || fromButton) {
        showCallout(stage, marker, {
          pct,
          undoTime: prevTime,
          durationMs: 2600,
          persistent: false
        });
      }
    }
  }

  // Smooth scrub helper when a pointer drag begins on top of a dot (Anti-Misclick Layer 1)
  function scrubStageToClientX(stage, clientX) {
    const audio = hooksState.audio;
    const entry = hooksState.currentEntry;
    const dur = getEffectiveDuration(entry);
    if (!audio || !dur) return;
    const rect = stage.inputEl.getBoundingClientRect();
    if (!rect.width) return;
    const thumbR = stage.kind === 'mini' ? 6 : 9;
    const usable = Math.max(1, rect.width - thumbR * 2);
    const pct = clamp((clientX - rect.left - thumbR) / usable, 0, 1);
    const nextTime = pct * dur;
    stage.inputEl.value = String(Math.round(pct * 1000));
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = nextTime;
    }
    syncAllProgress(nextTime, dur);
  }

  // Render interactive dots with Voronoi anti-overlap hitboxes + 5-layer anti-misclick guard
  function renderStageDots(stage, entry) {
    const container = stage.dotsEl;
    if (!container) return;
    container.innerHTML = '';

    const dur = getEffectiveDuration(entry);
    if (!entry || !Array.isArray(entry.m) || !entry.m.length || dur <= 0) return;

    const markers = entry.m;
    const trackWidth = stage.root.clientWidth || (stage.kind === 'mini' ? 280 : 340);
    const maxHitW = stage.kind === 'mini' ? 22 : 36;
    const minHitW = stage.kind === 'mini' ? 16 : 24;

    const pcts = markers.map(m => clamp(m.t / dur, 0.03, 0.97));

    markers.forEach((marker, idx) => {
      const pct = pcts[idx];
      // Anti-Misclick Layer 3: Voronoi midpoint hit-width so adjacent dots NEVER steal clicks
      let nearestGapPx = trackWidth;
      if (idx > 0) nearestGapPx = Math.min(nearestGapPx, (pct - pcts[idx - 1]) * trackWidth);
      if (idx < pcts.length - 1) nearestGapPx = Math.min(nearestGapPx, (pcts[idx + 1] - pct) * trackWidth);
      const hitW = clamp(Math.floor(nearestGapPx * 0.82), minHitW, maxHitW);

      const info = formatMarkerLabel(marker);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'seek-dot';
      btn.dataset.kind = marker.k || 'peak';
      btn.dataset.index = String(idx);
      btn.style.setProperty('--pct', String(pct));
      btn.style.setProperty('--dot-hit-w', `${hitW}px`);
      btn.setAttribute('aria-label', `Nhảy đến ${info.aria}`);
      btn.innerHTML = '<span class="seek-dot-core" aria-hidden="true"></span>';

      // Desktop hover preview tooltip
      btn.addEventListener('pointerenter', e => {
        if (e.pointerType !== 'mouse' || stage.isScrubbing || stage.calloutPinned) return;
        showCallout(stage, marker, { pct, persistent: true });
      });
      btn.addEventListener('pointerleave', e => {
        if (e.pointerType !== 'mouse' || stage.calloutPinned) return;
        hideCallout(stage);
      });

      // Keyboard accessibility (Enter / Space)
      btn.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          jumpToMarker(marker, stage);
        }
      });

      // Anti-Misclick Layers 1, 2 & 4: Unified Pointer Intent State Machine
      let gesture = null;

      btn.addEventListener('pointerdown', e => {
        if (e.button && e.button !== 0) return;
        const now = Date.now();
        // Layer 2: Ignore accidental touch right after a scrub finishes
        if (now - hooksState.lastScrubEndAt < 260) return;

        const isTouch = e.pointerType === 'touch';
        const dragThreshold = isTouch ? 8 : 5;
        const verticalThreshold = isTouch ? 8 : 10;

        // Check thumb proximity for smarter drag handoff
        const currentPct = Number(stage.inputEl.value || 0) / 1000;
        const thumbDistPx = Math.abs(pct - currentPct) * trackWidth;
        const nearThumb = thumbDistPx < (isTouch ? 18 : 12);

        gesture = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          startTime: now,
          isTouch,
          dragThreshold,
          verticalThreshold,
          nearThumb,
          mode: 'pending', // 'pending' | 'scrub' | 'scroll' | 'peek'
          peekTimer: null
        };

        try { btn.setPointerCapture(e.pointerId); } catch {}

        // Long-press peek (> 460ms): preview label safely without jumping!
        gesture.peekTimer = setTimeout(() => {
          if (!gesture || gesture.mode !== 'pending') return;
          gesture.mode = 'peek';
          btn.classList.add('is-peeking');
          showCallout(stage, marker, { pct, persistent: true });
        }, 460);
      });

      btn.addEventListener('pointermove', e => {
        if (!gesture || e.pointerId !== gesture.pointerId) return;
        const dx = e.clientX - gesture.startX;
        const dy = e.clientY - gesture.startY;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);

        if (gesture.mode === 'pending') {
          // Vertical scroll gesture -> cancel dot tap so mobile scrolling never mis-jumps
          if (absY >= gesture.verticalThreshold && absY > absX * 1.15) {
            clearTimeout(gesture.peekTimer);
            gesture.mode = 'scroll';
            try { btn.releasePointerCapture(e.pointerId); } catch {}
            return;
          }
          // Horizontal drag gesture -> seamlessly hand off to smooth seekbar scrubbing!
          const effectiveDragThreshold = gesture.nearThumb ? Math.max(4, gesture.dragThreshold - 3) : gesture.dragThreshold;
          if (absX >= effectiveDragThreshold) {
            clearTimeout(gesture.peekTimer);
            gesture.mode = 'scrub';
            stage.isScrubbing = true;
            stage.root.classList.add('is-scrubbing');
            hideCallout(stage);
            scrubStageToClientX(stage, e.clientX);
          }
        } else if (gesture.mode === 'scrub') {
          scrubStageToClientX(stage, e.clientX);
        } else if (gesture.mode === 'peek') {
          // Sliding while peeking switches cleanly into smooth scrubbing
          if (absX > 16) {
            gesture.mode = 'scrub';
            btn.classList.remove('is-peeking');
            stage.isScrubbing = true;
            stage.root.classList.add('is-scrubbing');
            hideCallout(stage);
            scrubStageToClientX(stage, e.clientX);
          }
        }
      });

      const finishGesture = (e, cancelled) => {
        if (!gesture || e.pointerId !== gesture.pointerId) return;
        clearTimeout(gesture.peekTimer);
        btn.classList.remove('is-peeking');
        const finished = gesture;
        gesture = null;
        try { btn.releasePointerCapture(e.pointerId); } catch {}

        if (finished.mode === 'scrub') {
          stage.isScrubbing = false;
          stage.root.classList.remove('is-scrubbing');
          hooksState.lastScrubEndAt = Date.now();
          return;
        }
        if (finished.mode === 'peek') {
          // User deliberately held to peek -> gently dismiss after 1.6s without jumping
          stage.calloutTimer = setTimeout(() => hideCallout(stage), 1600);
          return;
        }
        if (cancelled || finished.mode === 'scroll') return;

        // Crisp stationary tap (< 460ms, < 8px movement) -> Instant jump & play!
        const elapsed = Date.now() - finished.startTime;
        const dx = Math.abs(e.clientX - finished.startX);
        const dy = Math.abs(e.clientY - finished.startY);
        if (elapsed < 460 && dx < finished.dragThreshold && dy < finished.verticalThreshold) {
          jumpToMarker(marker, stage);
        }
      };

      btn.addEventListener('pointerup', e => finishGesture(e, false));
      btn.addEventListener('pointercancel', e => finishGesture(e, true));

      container.appendChild(btn);
    });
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
    if (fullTime) fullTime.textContent = primaryStr;
    if (fullBtn) {
      const inHook = Number.isFinite(currentTime) && currentTime >= primary.t - 1 && currentTime <= primary.t + 18;
      fullBtn.classList.toggle('is-in-hook', inHook);
      fullBtn.setAttribute('aria-label', `Nghe Hook chính tại ${primaryStr}`);
      fullBtn.title = `${primary.l || 'Hook chính'}${primary.s ? ` · ${primary.s}` : ''} (${primaryStr})`;
    }
    if (miniBtn) {
      const inHook = Number.isFinite(currentTime) && currentTime >= primary.t - 1 && currentTime <= primary.t + 18;
      miniBtn.classList.toggle('is-in-hook', inHook);
      miniBtn.title = `Nghe Hook chính (${primaryStr})`;
    }
  }

  function syncAllProgress(currentTime, duration) {
    const entry = hooksState.currentEntry;
    const dur = Number.isFinite(duration) && duration > 0 ? duration : getEffectiveDuration(entry);
    const pct = dur > 0 ? clamp((Number(currentTime) || 0) / dur, 0, 1) : 0;

    // Detect if playback head is near any marker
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
      if (stage.clipRect && stage.svgWidth) {
        stage.clipRect.setAttribute('width', (pct * stage.svgWidth).toFixed(2));
      }
      if (stage.dotsEl && entry && Array.isArray(entry.m)) {
        const trackW = stage.root.clientWidth || 300;
        const children = stage.dotsEl.children;
        for (let i = 0; i < children.length; i++) {
          const dot = children[i];
          dot.classList.toggle('is-active', i === activeIdx);
          const dotPct = Number(dot.style.getPropertyValue('--pct') || 0);
          dot.classList.toggle('is-near-thumb', Math.abs(dotPct - pct) * trackW < 15);
        }
      }
    }

    updateHookButtons(entry, currentTime);
  }

  function renderCurrentTrack() {
    const entry = resolveEntry(hooksState.currentTrack);
    hooksState.currentEntry = entry;
    const dur = getEffectiveDuration(entry);
    hooksState.duration = dur;

    const hasHooks = Boolean(entry && Array.isArray(entry.m) && entry.m.length && dur > 0);
    for (const stage of hooksState.stages) {
      hideCallout(stage);
      stage.root.classList.toggle('has-hooks', hasHooks);
      if (hasHooks) {
        renderStageHeatmap(stage, entry);
        renderStageDots(stage, entry);
      } else {
        if (stage.heatmapEl) stage.heatmapEl.innerHTML = '';
        if (stage.dotsEl) stage.dotsEl.innerHTML = '';
        stage.clipRect = null;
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

  function bindStage(kind, rootId, inputId, heatmapId, dotsId, calloutId) {
    const root = document.getElementById(rootId);
    const inputEl = document.getElementById(inputId);
    const heatmapEl = document.getElementById(heatmapId);
    const dotsEl = document.getElementById(dotsId);
    const calloutEl = document.getElementById(calloutId);
    if (!root || !inputEl) return null;

    const stage = {
      kind,
      root,
      inputEl,
      heatmapEl,
      dotsEl,
      calloutEl,
      clipRect: null,
      svgWidth: kind === 'mini' ? 240 : 320,
      isScrubbing: false,
      calloutTimer: null,
      calloutPinned: false,
      calloutHovered: false
    };

    // Pause callout auto-dismiss while hovering Undo button on desktop
    if (calloutEl) {
      calloutEl.addEventListener('pointerenter', () => { stage.calloutHovered = true; });
      calloutEl.addEventListener('pointerleave', () => {
        stage.calloutHovered = false;
        if (stage.calloutPinned) {
          clearTimeout(stage.calloutTimer);
          stage.calloutTimer = setTimeout(() => hideCallout(stage), 1400);
        }
      });
    }

    // Track native range scrubbing to engage Layer 2 anti-misclick guard
    const startNativeScrub = () => {
      stage.isScrubbing = true;
      stage.root.classList.add('is-scrubbing');
    };
    const endNativeScrub = () => {
      if (!stage.isScrubbing) return;
      stage.isScrubbing = false;
      stage.root.classList.remove('is-scrubbing');
      hooksState.lastScrubEndAt = Date.now();
    };

    inputEl.addEventListener('pointerdown', startNativeScrub);
    inputEl.addEventListener('pointerup', endNativeScrub);
    inputEl.addEventListener('pointercancel', endNativeScrub);
    inputEl.addEventListener('change', endNativeScrub);
    inputEl.addEventListener('input', () => {
      const pct = clamp(Number(inputEl.value || 0) / 1000, 0, 1);
      const dur = getEffectiveDuration(hooksState.currentEntry);
      syncAllProgress(pct * dur, dur);
    });

    return stage;
  }

  let initialized = false;
  function init({ audio }) {
    if (initialized) return;
    initialized = true;
    hooksState.audio = audio;

    const fullStage = bindStage('full', 'full-seek-stage', 'full-seek', 'full-seek-heatmap', 'full-seek-dots', 'full-seek-callout');
    const miniStage = bindStage('mini', 'mini-seek-stage', 'seek-bar', 'mini-seek-heatmap', 'mini-seek-dots', 'mini-seek-callout');
    hooksState.stages = [fullStage, miniStage].filter(Boolean);

    // 1-tap "⚡ Nghe Hook" buttons
    const onHookButtonClick = stageKind => {
      const primary = getPrimaryMarker(hooksState.currentEntry);
      if (!primary) return;
      const stage = hooksState.stages.find(s => s.kind === stageKind) || hooksState.stages[0];
      jumpToMarker(primary, stage, { fromButton: true });
    };

    document.getElementById('full-hook-btn')?.addEventListener('click', () => onHookButtonClick('full'));
    document.getElementById('mini-hook-btn')?.addEventListener('click', () => onHookButtonClick('mini'));

    // Recompute Voronoi dot hit-widths cleanly on viewport rotation/resize
    let resizeRaf = null;
    window.addEventListener('resize', () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        if (hooksState.currentEntry) {
          for (const stage of hooksState.stages) renderStageDots(stage, hooksState.currentEntry);
          syncAllProgress(hooksState.audio?.currentTime || 0, hooksState.audio?.duration || 0);
        }
      });
    });

    // Sync on metadata loaded (when actual audio duration becomes known)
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
      for (const stage of hooksState.stages) renderStageDots(stage, hooksState.currentEntry);
      syncAllProgress(hooksState.audio?.currentTime || 0, hooksState.audio?.duration || 0);
    });
  }

  window.PinkTuneHooks = {
    init,
    setTrack,
    syncProgress: syncAllProgress,
    refreshLayout,
    jumpToPrimaryHook: () => {
      const primary = getPrimaryMarker(hooksState.currentEntry);
      if (primary) jumpToMarker(primary, null, { fromButton: true });
    },
    getTrackHooks: resolveEntry
  };
})();
