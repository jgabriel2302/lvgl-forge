'use strict';
// Serialized with the preview. Only the editor gets a canvas toolbar.
function workspace(box, prefs, save, button, make, show, api) {
  const root = document.getElementById('forge-workspace');
  const bar = root.querySelector('header');
  const view = root.querySelector('main');
  const size = view.firstElementChild;
  const display = size.firstElementChild;
  const width = display.offsetWidth,
    height = display.offsetHeight;
  const narrow = window.matchMedia('(max-width: 640px)');
  const dimensions = make('span', bar, width + ' × ' + height);
  dimensions.className = 'forge-dimensions';
  const group = make('div', bar);
  const control = (parent, text, label, fn) => {
    const b = button(parent, text, fn);
    b.title = label;
    b.setAttribute('aria-label', label);
    return b;
  };
  if (api) {
    const actions = make('span', bar);
    actions.className = 'forge-device-actions';
    bar.insertBefore(actions, group);
    control(actions, '✓ Verify', 'Verify project', () =>
      api.postMessage({ type: 'device.verify' }),
    );
    control(actions, '↑ Upload', 'Upload to device', () =>
      api.postMessage({ type: 'device.upload' }),
    );
    window.addEventListener('message', ({ data }) => {
      if (data?.type === 'device.busy') for (const b of actions.children) b.disabled = data.busy;
      if (data?.type === 'device.debug') panel(true);
    });
  }
  let scale = 1;
  const minus = control(group, '−', 'Zoom out', () => zoom(scale / 1.25));
  const readout = control(group, '100%', 'Actual size (1:1)', () => zoom(1));
  const plus = control(group, '+', 'Zoom in', () => zoom(scale * 1.25));
  const fit = control(bar, 'Fit', 'Fit display to canvas', () => zoom(null));
  const toggle = control(bar, 'Tools', 'Toggle developer tools', () => panel(box.hidden));
  toggle.setAttribute('aria-controls', 'forge-inspector');
  box.id = 'forge-inspector';
  const clamp = (n) => Math.min(4, Math.max(0.1, n));
  function layout() {
    root.style.setProperty('--toolbar-height', bar.offsetHeight + 'px');
    const w = view.clientWidth,
      h = view.clientHeight;
    if (!w || !h || !width || !height) return;
    const auto = prefs.zoom == null;
    const next = auto
      ? Math.max(0.01, Math.min((w - 48) / width, (h - 48) / height, 4))
      : clamp(prefs.zoom);
    if (next === scale && size.style.width) return;
    scale = next;
    size.style.width = width * scale + 'px';
    size.style.height = height * scale + 'px';
    display.style.transform = 'scale(' + scale + ')';
    readout.textContent = Math.round(100 * scale) + '%';
    minus.disabled = scale <= 0.1;
    plus.disabled = scale >= 4;
    fit.setAttribute('aria-pressed', String(auto));
    view.scrollLeft = (view.scrollWidth - w) / 2;
    view.scrollTop = (view.scrollHeight - h) / 2;
  }
  function zoom(value) {
    prefs.zoom = value === null ? null : clamp(value);
    fit.setAttribute('aria-pressed', String(value === null));
    layout();
    save();
  }
  function panel(open) {
    if (narrow.matches) prefs.drawer = open;
    else prefs.open = open;
    box.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    show();
  }
  root.append(box);
  const adapt = () => panel(narrow.matches ? !!prefs.drawer : prefs.open !== false);
  narrow.addEventListener('change', adapt);
  adapt();
  const observer = new ResizeObserver(layout);
  observer.observe(view);
  observer.observe(bar);
  layout();
  view.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(scale * Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.003));
    },
    { passive: false },
  );
  // Pan without intercepting normal touchscreen gestures.
  let space = false,
    drag;
  function reset() {
    space = false;
    drag = null;
    view.classList.remove('pan', 'dragging');
  }
  window.addEventListener('blur', reset);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && narrow.matches && !box.hidden) panel(false);
    if (
      e.code !== 'Space' ||
      e.target.closest('button,input,select,textarea,summary,[data-forge-click]')
    )
      return;
    e.preventDefault();
    space = true;
    view.classList.add('pan');
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') reset();
  });
  view.addEventListener(
    'pointerdown',
    (e) => {
      if (narrow.matches && !box.hidden) {
        panel(false);
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      if (e.button !== 1 && !(space && e.button === 0)) return;
      e.stopPropagation();
      e.preventDefault();
      view.setPointerCapture(e.pointerId);
      view.classList.add('dragging');
      drag = { id: e.pointerId, x: e.clientX + view.scrollLeft, y: e.clientY + view.scrollTop };
    },
    true,
  );
  view.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    view.scrollLeft = drag.x - e.clientX;
    view.scrollTop = drag.y - e.clientY;
  });
  view.addEventListener('lostpointercapture', () => {
    drag = null;
    view.classList.remove('dragging');
  });
}

const css = `
body:has(#forge-workspace){display:block;min-height:0;height:100vh;overflow:hidden;padding:0}
#forge-workspace{display:flex;height:100%;width:100%;background:#15191f;color:#e0e6ec}
#forge-workspace article.forge-stage{flex:1;min-width:0;display:grid;grid-template-rows:auto minmax(0,1fr)}
.forge-stage>header{display:flex;align-items:center;gap:8px;min-height:48px;box-sizing:border-box;padding:7px 12px;border-bottom:1px solid #343c47;background:#1e242c;font:12px system-ui;flex-wrap:wrap}
.forge-device-actions{display:flex;gap:5px}
.forge-stage>header .forge-device-actions button:last-child{background:#136562;color:#fff;border-color:#288782}
.forge-stage>header .forge-device-actions button:last-child:hover{background:#1b7773}
@container (max-width:510px){.forge-dimensions{display:none}}
.forge-dimensions{color:#acbac9;font-variant-numeric:tabular-nums;margin-right:auto}
.forge-stage>header div{display:flex;align-items:center}
.forge-stage>header button{font:inherit;font-weight:500;cursor:pointer;background:#29313d;border:1px solid #414c5a;color:inherit;padding:0 10px;height:29px;border-radius:6px;min-width:30px}
.forge-stage>header div button{border-radius:0;padding:0 6px;font-size:16px}
.forge-stage>header div button:first-child{border-radius:6px 0 0 6px}
.forge-stage>header div button:nth-child(2){min-width:58px;font-size:12px;font-variant-numeric:tabular-nums;border-inline:0}
.forge-stage>header div button:last-child{border-radius:0 6px 6px 0}
.forge-stage>header button:hover{background:#374556}
.forge-stage>header button[aria-pressed=true]{color:#87efe1;border-color:#337b79;background:#163e40}
.forge-stage>header button:disabled{opacity:.42;cursor:default}
.forge-stage>header button:last-child[aria-expanded]{display:flex;align-items:center;gap:7px}
.forge-stage>header button[aria-expanded]:before{content:'';width:12px;height:10px;border:1px solid currentColor;border-radius:2px;box-shadow:inset -4px 0 currentColor}
.forge-stage>header button[aria-expanded=true]{color:#93e5da}
.forge-stage main{display:flex;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain;box-sizing:border-box;padding:24px;background:radial-gradient(#30363f .8px,transparent 1px) center/18px 18px}
.forge-stage main>div{flex:none;margin:auto;overflow:clip;isolation:isolate}
.forge-stage main>div>div{transform-origin:top left}
.forge-stage main.pan *{cursor:grab!important}
.forge-stage main.dragging *{cursor:grabbing!important}
.forge-tools.forge-controls{position:relative;flex:none;width:clamp(310px,32vw,390px);max-width:100%;height:100%;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;margin:0;padding:0 14px 14px;border:none;border-left:1px solid #37404c;border-radius:0;background:#1e242c}
.forge-tools>h2{display:flex;align-items:center;height:48px;box-sizing:border-box;margin:0 -14px;padding:0 15px;border-bottom:1px solid #343c47;font-size:14px;font-weight:600;background:#1e242c}
.forge-tools>details{border-bottom:1px solid #37404c;padding:14px 0}
.forge-tools>details summary{font-size:13px}
.forge-tools>details summary::marker{color:#70dacf}
.forge-tools>details output{margin-bottom:0;font:12px system-ui}
.forge-tools nav{background:#1e242c;position:sticky;top:0;z-index:1;margin:0;padding:14px 0}
.forge-tools nav button{border-color:transparent;background:#2c3542;font-size:11.5px}
.forge-tools nav button[aria-pressed=true]{border-color:#308886;background:#14595d;color:#e1fffc}
.forge-tools section{padding:10px 0;border-top:1px solid #37404c;min-width:0}
.forge-tools section>input[type=text],.forge-tools section>input[type=search]{width:100%;max-width:100%}
.forge-tools section>div{margin-top:0;padding:7px 0;border-bottom:1px solid #2b333d}
.forge-tools section>div>span{font-size:12px}
.forge-tools section>div :is(input,select){min-width:0}
.forge-tools :is(input,button,select):focus-visible,.forge-stage header button:focus-visible{outline:2px solid #71dacf;outline-offset:1px}
.forge-stage{container-type:inline-size}
@container (max-width:385px){.forge-dimensions{display:none}.forge-stage>header{justify-content:center;gap:5px;padding-inline:4px}}
@media(max-width:640px){.forge-tools.forge-controls{position:absolute;right:0;top:var(--toolbar-height,48px);height:calc(100% - var(--toolbar-height,48px));width:min(330px,100%);box-shadow:-10px 8px 26px #0005;z-index:3}}

`;
module.exports = { workspace, css };
