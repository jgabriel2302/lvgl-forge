'use strict';
const { pixels } = require('./native.cjs');
// Approximate the native controls with script-free markup for the VS Code webview.
function previewNative({ index, native: a, style: { width: w, height: h } }, escape) {
  const blue = '#2587ea',
    paper = '#f4f7fa',
    ink = '#1c2938';
  const box = (content, style = '') =>
    `<div style="box-sizing:border-box;width:100%;height:100%;display:flex;align-items:center;justify-content:center;${style}">${content}</div>`;
  const card = (content, style = '') =>
    box(content, `background:${paper};color:${ink};border-radius:7px;gap:6px;${style}`);
  const list = (items, selected = -1) =>
    items
      .map(
        (s, i) =>
          `<span style="padding:5px;border-radius:4px;${i === selected ? 'background:' + blue + ';color:white' : ''}">${escape(s)}</span>`,
      )
      .join('');
  const svg = (content) =>
    `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${content}</svg>`;
  const circle = (r, fill) =>
    `<span style="display:block;width:${r}px;height:${r}px;border-radius:50%;background:${fill}"></span>`;
  const icon = (s) =>
    box(
      escape(
        {
          play: '▶',
          pause: 'Ⅱ',
          wifi: '◉',
          settings: '⚙',
          ok: '✓',
          home: '⌂',
          close: '×',
          bell: '♢',
          power: '⏻',
          charge: 'ϟ',
          audio: '♫',
        }[s] ?? (s.startsWith('battery') ? '▰' : s),
      ),
      'font-size:20px',
    );
  switch (a.kind) {
    case 'obj':
      return '';
    case 'label':
      return escape(a.text);
    case 'bar':
    case 'slider':
      return box(
        `<div data-meter-fill style="position:absolute;height:100%;left:0;width:${a.value}%;border-radius:999px;background:${blue}"></div>` +
          (a.kind === 'slider'
            ? `<span style="position:absolute;left:calc(${a.value}% - 7px)">${circle(14, 'white')}</span>`
            : ''),
        'background:#b4d7f6;border-radius:999px',
      );
    case 'arc':
    case 'spinner': {
      const r = Math.min(w, h) / 2 - 5;
      const stroke = `<circle cx="${w / 2}" cy="${h / 2}" r="${Math.max(1, r)}" fill="none" stroke-width="8" pathLength="100" transform="rotate(135 ${w / 2} ${h / 2})"`;
      const max = a.kind === 'arc' ? 75 : 100;
      const arc = svg(
        `${stroke} stroke="#b4d7f6" stroke-dasharray="${max} 100"/>${stroke} stroke="${blue}" stroke-dasharray="${((a.value ?? 20) * max) / 100} 100"/>`,
      );
      if (a.kind === 'arc') return arc;
      return `<style>@keyframes forge-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.forge-spinner{animation:none!important}}</style><div class="forge-spinner" style="width:100%;height:100%;animation:forge-spin ${a.period}ms linear infinite">${arc}</div>`;
    }
    case 'switch':
      return box(
        circle(Math.max(1, h - 6), 'white'),
        `padding:3px;justify-content:${a.checked ? 'flex-end' : 'flex-start'};background:${a.checked ? blue : '#98a6b0'};border-radius:999px`,
      );
    case 'checkbox':
      return box(
        `<span style="width:20px;text-align:center;border-radius:4px;background:${blue};color:white">${a.checked ? '✓' : '&nbsp;'}</span>${escape(a.text)}`,
        'gap:7px;justify-content:flex-start',
      );
    case 'led':
      return box('', `border-radius:50%;background:${a.tint};opacity:${a.brightness / 255}`);
    case 'scale':
      return svg(
        Array.from(
          { length: a.ticks },
          (_, i) =>
            `<path stroke="currentColor" d="M${1 + (i * (w - 2)) / (a.ticks - 1)} 2v${i % 5 ? 7 : 15}"/>`,
        ).join('') +
          '<text x="0" y="35" fill="currentColor">0</text><text x="100%" text-anchor="end" y="35" fill="currentColor">100</text>',
      );
    case 'chart':
    case 'line': {
      const values = a.values || a.points;
      const pts = values
        .map((y, i) =>
          [1 + (i * (w - 2)) / (values.length - 1), 1 + ((100 - y) * (h - 2)) / 100].join(','),
        )
        .join(' ');
      return svg(
        (a.values ? '<rect width="100%" height="100%" fill="#f3f6f9" rx="6"/>' : '') +
          `<polyline points="${pts}" stroke="${a.tint}" stroke-width="2" fill="none"/>`,
      );
    }
    case 'dropdown':
      return card(escape(a.items[a.selected]) + ' ▾');
    case 'roller':
      return card(list(a.items, a.selected), 'flex-direction:column;gap:0');
    case 'spinbox':
      return card(String(a.value).padStart(4, '0'), 'letter-spacing:4px');
    case 'textarea':
      return card(escape(a.text || a.placeholder), 'justify-content:flex-start;padding:8px');
    case 'keyboard':
      return card(
        (a.mode === 'text'
          ? ['Q W E R T Y U I O P', 'A S D F G H J K L', 'Z X C V B N M', '123   ━━━   ↵']
          : ['1 2 3', '4 5 6', '7 8 9', '0  ⌫']
        ).join('<br>'),
        'text-align:center;line-height:1.75;word-spacing:5px',
      );
    case 'buttonmatrix':
      return card(list(a.items));
    case 'calendar': {
      const [y, m, d] = a.date;
      const cells = Array(new Date(Date.UTC(y, m - 1, 1)).getUTCDay())
        .fill('')
        .concat(
          Array.from({ length: new Date(Date.UTC(y, m, 0)).getUTCDate() }, (_, i) => String(i + 1)),
        );
      return card(
        `<b>${y} / ${m}</b><div style="display:grid;grid-template-columns:repeat(7,1fr);text-align:center">${list(cells, cells.indexOf(String(d)))}</div>`,
        'flex-direction:column;font-size:12px;gap:0',
      );
    }
    case 'table':
      return card(
        list(a.rows.flat()),
        `display:grid;grid-template-columns:repeat(${a.rows[0].length},1fr);padding:4px`,
      );
    case 'list':
    case 'menu':
      return card(
        (a.title ? '<b>' + escape(a.title) + '</b>' : '') + list(a.items),
        'flex-direction:column;align-items:flex-start;padding:12px',
      );
    case 'msgbox':
    case 'win':
      return card('<b>' + escape(a.title) + '</b><br>' + escape(a.text), 'flex-direction:column');
    case 'tabview':
      return card(
        '<div>' + list(a.items, 0) + '</div>' + escape(a.items[0]),
        'flex-direction:column;gap:24px',
      );
    case 'tileview':
      return card(escape(a.items[0]) + '  ›');
    case 'spangroup':
      return escape(a.text) + `<span style="color:${a.tint}">${escape(a.accent)}</span>`;
    case 'image':
    case 'animimg':
      return icon(a.symbol ?? a.frames[0]);
    case 'canvas':
      return box('', 'background:' + a.fill);
    case 'icon':
      if (a.styled)
        return svg(require('./icon-paint.cjs').previewIcon(a, w, pixels(a.bitmap), index));
    // fall through
    case 'imagebutton':
      return svg(
        pixels(a.bitmap)
          .map((bit, i) =>
            bit
              ? `<rect x="${i % w}" y="${Math.floor(i / w)}" width="1" height="1" fill="${a.tint}" opacity="${bit / 255}"/>`
              : '',
          )
          .join(''),
      );
    default:
      throw Error('Missing native preview for ' + a.kind);
  }
}
module.exports = { previewNative };
