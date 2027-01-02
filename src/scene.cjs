'use strict';
// Scene files contain data only. Keep the webview renderer fixed and CSP-hashed.
function read(text) {
  function check(ok) {
    if (!ok) throw Error('Invalid scene data');
  }
  check(typeof text === 'string' && text.length <= 800000);
  const m = JSON.parse(text);
  const list = (a, n) => Array.isArray(a) && a.length > 0 && a.length <= n;
  const title = (t) => typeof t === 'string' && t.length <= 48;
  check(m && Number.isInteger(m.size) && m.size >= 16 && m.size <= 512);
  if (m.overlayMorph !== undefined) {
    check(m.overlay && list(m.overlayMorph, 64));
    for (const row of m.overlayMorph)
      check(
        Array.isArray(row) &&
          row.length === 10 &&
          row.every((v, i) => Number.isInteger(v) && v >= 0 && v <= (i < 2 ? 999 : 4096)),
      );
  }
  if (m.extraOverlays !== undefined) {
    check(m.overlay && list(m.extraOverlays, 8));
    const ids = new Set([m.overlay]);
    for (const spec of m.extraOverlays) {
      check(spec && title(spec.id) && !ids.has(spec.id) && list(spec.bands, 64));
      ids.add(spec.id);
      for (const band of spec.bands)
        check(
          Array.isArray(band) &&
            band.length === 4 &&
            band.every((v, i) => Number.isInteger(v) && v >= 0 && v <= (i < 2 ? 999 : 100)) &&
            band[2] <= band[3],
        );
    }
  }
  check(m.overlayAccent === undefined || typeof m.overlayAccent === 'boolean');
  check(m.overlay === undefined || title(m.overlay));
  check(list(m.themes, 8) && list(m.maps, 4) && list(m.frames, 64));
  for (const t of m.themes) {
    check(
      t &&
        title(t.name) &&
        list(t.colors, 32) &&
        t.colors.length >= 6 &&
        t.colors.every((c) => typeof c === 'string' && /^#[a-fA-F0-9]{6}$/.test(c)),
    );
    if (t.filter !== undefined)
      check(
        Array.isArray(t.filter) &&
          t.filter.length === 3 &&
          t.filter.every((c) => typeof c === 'string' && /^#[a-fA-F0-9]{6}$/.test(c)),
      );
  }
  for (const b of m.maps) {
    check(b && title(b.name));
    require('./material.cjs').validateMap(b, m.size, check);
  }
  for (const frame of m.frames) {
    check(
      frame &&
        title(frame.id) &&
        list(frame.layers, 64) &&
        frame.layers.length === m.frames[0].layers.length,
    );
    frame.layers.forEach((l, i) => {
      check(
        l &&
          ['oval', 'curve', 'glow', 'shade', 'ring'].includes(l.type) &&
          l.type === m.frames[0].layers[i].type,
      );
      check(
        ['', 'shut', 'follow', 'pulse'].includes(l.motion) &&
          (l.motion !== 'follow' || frame.layers[i - 1]?.motion === 'shut'),
      );
      check(
        Number.isInteger(l.paint) &&
          l.paint >= 0 &&
          m.themes.every((t) => l.paint < t.colors.length),
      );
      check(
        Array.isArray(l.v) &&
          l.v.length === 7 &&
          l.v.every((v) => Number.isFinite(v) && Math.abs(v) <= 4096) &&
          l.v[2] > 0 &&
          l.v[3] > 0,
      );
    });
  }
  return m;
}
function render(host, model, overlay, makeSampler, channels) {
  const { size, themes, maps, frames } = model;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.style.cssText = 'width:100%;height:100%;touch-action:none;cursor:pointer;display:block';
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const base = document.createElement('canvas');
  base.width = base.height = size;
  const bg = base.getContext('2d');
  let theme = 0,
    map = 0,
    index = 0,
    edit = false,
    down,
    animation;
  let start = 0,
    last = 0,
    phase = 0,
    next = 2800;
  let from = frames[0].layers.map((l) => l.v),
    current = from;
  const clamp = (x) => Math.max(0, Math.min(x, 1));
  const ease = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x));
  const mix = (a, b, t) => a + (b - a) * t;
  const extra = (model.extraOverlays ?? []).map((spec) => {
    const box = document.getElementById('forge-' + spec.index);
    const indicator = box.querySelector('circle:last-child');
    return {
      box,
      indicator,
      bands: spec.bands.map(([group, child, min, max]) => [
        box.children[group].children[child],
        min,
        max,
      ]),
    };
  });
  const overlays = overlay ? [overlay, ...extra.map((s) => s.box)] : [];
  for (const box of overlays) box.style.pointerEvents = 'none';
  const toneCache = new Map();
  function recolor() {
    const c = themes[theme].colors;
    for (const paint of model.paints ?? []) {
      if (paint.icon) {
        const key = '--forge-icon-' + paint.index + '-';
        const root = document.documentElement.style;
        root.setProperty(key + 'fill', c[paint.fill]);
        root.setProperty(key + 'end', c[paint.gradient ?? paint.fill]);
        root.setProperty(key + 'stroke', c[paint.border ?? paint.fill]);
        continue;
      }
      const style = document.getElementById('forge-' + paint.index).style;
      style.backgroundColor = c[paint.fill];
      if (paint.gradient !== undefined)
        style.backgroundImage = 'linear-gradient(' + c[paint.fill] + ',' + c[paint.gradient] + ')';
      if (paint.border !== undefined) style.borderColor = c[paint.border];
    }
    const ramp = themes[theme].filter;
    const stops = (ramp || [c[1], c[0], c[5]]).map((hex) =>
      [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)),
    );
    const pivot = ramp ? 128 : 160;
    if (!toneCache.has(map)) {
      const sample = makeSampler(maps[map], size);
      const values = new Uint8Array(size * size);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) values[y * size + x] = sample(x, y);
      toneCache.set(map, values);
    }
    const tones = toneCache.get(map),
      image = bg.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const n = tones[i];
      const segment = n < pivot ? 0 : 1;
      const weight = segment ? (n - pivot) / (255 - pivot) : n / pivot;
      for (let j = 0; j < 3; j++)
        image.data[4 * i + j] = mix(stops[segment][j], stops[segment + 1][j], weight);
      image.data[4 * i + 3] = 255;
    }
    bg.putImageData(image, 0, 0);
    for (const overlay of overlays) {
      if (model.overlayAccent) {
        overlay.querySelectorAll('svg rect').forEach((el) => el.setAttribute('fill', c[2]));
        for (const el of overlay.querySelectorAll('div')) {
          if (el.style.backgroundColor) el.style.backgroundColor = c[2];
          if (el.style.color) el.style.color = c[2];
        }
      }
      overlay
        ?.querySelectorAll('svg circle')
        .forEach((el, i) => el.setAttribute('stroke', c[i ? 2 : 1]));
    }
  }
  const hits = [];
  function controls(c) {
    hits.length = 0;
    ctx.save();
    ctx.scale(size / 480, size / 480);
    function label(text, x, y, color = c[3]) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '20px sans-serif';
      ctx.fillStyle = color;
      ctx.fillText(text, x, y, 302);
    }
    function button(x, y, w, text, active, action, fill = c[5]) {
      const h = 46;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
      ctx.fillStyle = active && text ? c[3] : fill;
      ctx.fill();
      if (!text) {
        ctx.lineWidth = active ? 5 : 1;
        ctx.strokeStyle = c[3];
        ctx.stroke();
      }
      if (text) label(text, x, y, active ? c[5] : c[3]);
      hits.push({ x, y, w, action });
    }
    label('Color palette   /   ' + themes[theme].name, 240, 185);
    themes.forEach((t, i) =>
      button(
        240 + (i - (themes.length - 1) / 2) * Math.min(62, 380 / themes.length),
        230,
        46,
        '',
        i === theme,
        () => {
          theme = i;
        },
        t.colors[0],
      ),
    );
    label('Skin texture', 240, 279);
    maps.forEach((m, i) =>
      button(
        35 + ((i + 0.5) * 410) / maps.length,
        323,
        410 / maps.length - 6,
        m.name,
        i === map,
        () => {
          map = i;
        },
      ),
    );
    button(171, 384, 132, 'Reset', false, () => {
      theme = map = 0;
    });
    button(309, 384, 132, 'Done', true, () => {
      edit = false;
    });
    ctx.restore();
  }
  const indicator = model.overlayMorph && overlay?.querySelector('circle:last-child');
  const morphs = (model.overlayMorph || []).map(([group, child, ...box]) => [
    overlay?.children[group]?.children[child],
    box,
  ]);
  let lastProgress = -1;
  function animateOverlay() {
    for (const item of extra) {
      if (item.box.hidden && item.last !== undefined) continue;
      const n = Math.round(parseFloat(item.indicator.getAttribute('stroke-dasharray')));
      if (item.last === n) continue;
      item.last = n;
      for (const [part, min, max] of item.bands) part.hidden = n < min || n > max;
    }
    if (!indicator || overlay.hidden) return;
    const value = parseFloat(indicator.getAttribute('stroke-dasharray'));
    if (!Number.isFinite(value) || value === lastProgress) return;
    lastProgress = value;
    for (const [el, box] of morphs) {
      if (!el) continue;
      ['left', 'top', 'width', 'height'].forEach((key, i) => {
        el.style[key] = mix(box[i], box[i + 4], value / 100) + 'px';
      });
    }
  }
  const variants = (model.previewVariants ?? []).map(group => {
    const count = group.targets[0].fills.length;
    const items = group.targets.map(t => ({ ...t, style: document.getElementById('forge-' + t.index).style }));
    let previous, activeTheme, phase = 0, choice = Math.floor(Math.random() * count);
    return dt => {
      const key = channels[group.key].value;
      const changed = previous !== key;
      if (changed) {
        choice = (choice + 1 + Math.floor(Math.random() * (count - 1))) % count;
        phase = 0;
        previous = key;
      }
      const running = channels[group.running].value;
      if (running && !changed) phase = (phase + dt) % group.period;
      for (const t of items) {
        if (changed || theme !== activeTheme)
          t.style.backgroundColor = themes[theme].colors[t.fills[choice]];
        if (t.rotate && (running || changed))
          t.style.transform = 'rotate(' + (360 * phase / group.period) + 'deg)';
      }
      activeTheme = theme;
    };
  });
  function draw(now) {
    animateOverlay();
    animation = requestAnimationFrame(draw);
    if (now - last < 30) return;
    const dt = now - last;
    for (const update of variants) update(dt);
    last = now;
    if (now > next + 210) next = now + 2450 + Math.random() * 3200;
    const blink = now < next + 85 ? ease((now - next) / 85) : 1 - ease((now - next - 85) / 125);
    const c = themes[theme].colors,
      frame = frames[index],
      t = now * 0.001;
    current = frame.layers.map((l, i) =>
      l.v.map((n, j) => mix(from[i][j], n, ease((now - start) / 260))),
    );
    ctx.save();
    if (edit) {
      ctx.fillStyle = c[model.editBackground ?? 0];
      ctx.fillRect(0, 0, size, size);
      ctx.translate(size * 0.344, size * 0.034);
      ctx.scale(0.312, 0.312);
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
      ctx.clip();
    }
    ctx.drawImage(base, 0, 0);
    let height;
    frame.layers.forEach(({ type, paint, motion }, i) => {
      let [x, y, w, h, bend, tilt, opacity] = current[i];
      const k = size / 480;
      if (type !== 'ring' && type !== 'shade') y += k * 1.65 * Math.sin(t * 1.65);
      if (motion === 'shut' || motion === 'follow') {
        const side = x < size / 2 ? -1 : 1;
        x += k * (2.2 * Math.sin(t * 0.93) + 0.9 * Math.sin(t * 1.9 + side));
        y += k * 1.35 * Math.sin(t * 1.1 + 0.3 * side);
        if (motion === 'shut') height = h = mix(h, 9 * k, blink);
        else {
          opacity *= clamp((height / k - 21) / 26);
          y += 0.23 * (current[i - 1][3] - height);
          h *= clamp(height / k / 50);
        }
      }
      if (motion === 'pulse')
        h +=
          ease((now - start) / 260) *
          k *
          38 *
          (0.45 + 0.29 * Math.sin(t * 19) + 0.18 * Math.sin(t * 33));
      ctx.save();
      ctx.translate(x, y);
      ctx.globalAlpha = clamp(opacity / 100);
      ctx.fillStyle = ctx.strokeStyle = c[paint];
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (type === 'shade') ctx.fillRect(-w / 2, -h / 2, w, h);
      if (type === 'oval') {
        ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      if (type === 'glow') {
        ctx.scale(w / 2, h / 2);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        for (let j = 0; j <= 8; j++)
          g.addColorStop(
            j / 8,
            c[paint] +
              Math.round(255 * (1 - (j / 8) ** 2) ** 2)
                .toString(16)
                .padStart(2, '0'),
          );
        ctx.fillStyle = g;
        ctx.fillRect(-1, -1, 2, 2);
      }
      if (type === 'curve') {
        const r = Math.max(0.001, (w - h) / 2);
        if (h > 12 * k) bend *= clamp((w - h) / (0.8 * w));
        ctx.lineWidth = Math.min(w, h);
        ctx.moveTo(-r, -bend * 0.5 - tilt);
        ctx.quadraticCurveTo(0, bend * 1.5, r, -bend * 0.5 + tilt);
        ctx.stroke();
      }
      if (type === 'ring' && !edit && overlays.every((box) => box.hidden)) {
        phase += (tilt * dt * Math.PI) / 10000;
        const r = Math.max(0, (w - h) / 2);
        ctx.lineWidth = h;
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = c[2];
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = c[paint];
        ctx.arc(0, 0, r, phase, phase + 1.29);
        ctx.stroke();
      }
      ctx.restore();
    });
    ctx.restore();
    if (edit) controls(c);
  }
  let hold, origin;
  canvas.addEventListener('pointerdown', (e) => {
    if (edit) e.stopPropagation();
    origin = [e.clientX, e.clientY];
    down = performance.now();
    canvas.setPointerCapture(e.pointerId);
    if (!edit)
      hold = setTimeout(() => {
        edit = true;
        down = undefined;
      }, 450);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (edit) e.stopPropagation();
    if (!origin || down === undefined) return;
    const scale = size / canvas.getBoundingClientRect().width;
    if (Math.max(Math.abs(e.clientX - origin[0]), Math.abs(e.clientY - origin[1])) * scale >= 12) {
      clearTimeout(hold);
      down = undefined;
    }
  });
  canvas.addEventListener('pointercancel', () => {
    clearTimeout(hold);
    down = undefined;
  });
  canvas.addEventListener('pointerup', (e) => {
    clearTimeout(hold);
    if (down === undefined) return;
    const duration = performance.now() - down;
    down = undefined;
    if (edit) {
      const r = canvas.getBoundingClientRect(),
        x = ((e.clientX - r.left) * 480) / r.width,
        y = ((e.clientY - r.top) * 480) / r.height;
      hits.find((b) => Math.abs(x - b.x) < b.w / 2 && Math.abs(y - b.y) < 24)?.action();
      recolor();
    } else if (duration >= 450) edit = true;
    else {
      from = current;
      start = performance.now();
      index = (index + 1) % frames.length;
      canvas.title = frames[index].id;
    }
  });
  canvas.title = frames[0].id;
  recolor();
  animation = requestAnimationFrame(draw);
  window.addEventListener('pagehide', () => cancelAnimationFrame(animation));
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) animation = requestAnimationFrame(draw);
  });
}
module.exports = { read, render };
