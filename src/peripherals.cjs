'use strict';
// This function is serialized into the CSP-hashed preview script.
function peripherals({ devices }, swipes, values, element, update, controls, host) {
  const visible = (index) =>
    element(index).getClientRects().length && !element(index).closest('[hidden]');
  let notify;
  function turn(d, dir) {
    if (d.event) {
      notify?.(d.label, dir > 0 ? '+1' : '-1');
      if (!window.forgeRotate(d.id, dir)) notify?.(d.label, 'Inactive');
      return;
    }
    if (d.target !== undefined && visible(d.target)) {
      const pair = swipes.find((s) => s.index === d.target);
      update(dir > 0 ? pair : pair.right);
      notify?.(d.label, dir > 0 ? 'Next' : 'Previous');
      return;
    }
    if (!d.channel || (d.captureWithin !== undefined && visible(d.captureWithin))) {
      notify?.(d.label, 'Inactive');
      return;
    }
    const next = values[d.slot] + dir * d.step;
    window.forgePublishInt(d.channel, Math.max(d.min, Math.min(d.max, next)));
  }
  const knob = devices.find((d) => d.shortcuts);
  if (knob) {
    const ignore = (e) =>
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.target?.closest?.('.forge-controls,.forge-stage>header,input,select,textarea');
    window.addEventListener(
      'wheel',
      (e) => {
        if (
          ignore(e) ||
          (host && !e.target?.closest?.('.forge-stage main>div')) ||
          e.target?.closest?.('[data-forge-scroll]') ||
          !(e.deltaX || e.deltaY)
        )
          return;
        e.preventDefault();
        turn(knob, Math.sign(e.deltaX || -e.deltaY));
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => {
      if (ignore(e) || !['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      turn(knob, ['ArrowRight', 'ArrowUp'].includes(e.key) ? 1 : -1);
    });
  }
  if (controls) notify = controls(devices, values, turn, host);
  return notify;
}
function controls(devices, values, turn, host) {
  const panel = host ?? document.createElement('details');
  if (!host) {
    panel.className = 'forge-controls';
    panel.open = true;
  }
  const add = (parent, tag, text) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    parent.append(el);
    return el;
  };
  add(panel, 'summary', 'Peripherals');
  function row(name) {
    const line = add(panel, 'div');
    add(line, 'span', name);
    return line;
  }
  function button(line, title, click) {
    const el = add(line, 'button', title);
    el.type = 'button';
    if (click) el.addEventListener('click', click);
    return el;
  }
  const live = add(panel, 'output', 'Ready');
  live.setAttribute('aria-live', 'polite');
  const fields = [];
  for (const d of devices) {
    const line = row(d.label);
    if (d.type === 'encoder') {
      button(line, '↶ −', () => turn(d, -1)).title = 'Counterclockwise';
      button(line, '↷ +', () => turn(d, 1)).title = 'Clockwise';
      continue;
    }
    if (d.type === 'number') {
      const field = add(line, 'input');
      field.type = 'number';
      field.step = '1';
      field.min = d.min;
      field.max = d.max;
      field.setAttribute('aria-label', d.label);
      field.value = values[d.slot];
      fields.push([d.channel, field]);
      const send = () => {
        const v = field.valueAsNumber;
        if (!Number.isInteger(v) || v < d.min || v > d.max)
          live.textContent = 'Enter an integer from ' + d.min + ' to ' + d.max;
        else window.forgePublishInt(d.channel, v);
      };
      button(line, 'Send', send);
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') send();
      });
      continue;
    }
    const hold = button(line, d.event ? 'Press' : 'Hold');
    hold.setAttribute('aria-label', d.label);
    hold.setAttribute('aria-pressed', 'false');
    let pressed = false;
    function set(on) {
      if (pressed === on) return;
      pressed = on;
      hold.setAttribute('aria-pressed', String(on));
      if (d.event) {
        const active = window.forgeButton(d.id, on);
        live.textContent = d.label + ' = ' + (active ? (on ? 'Pressed' : 'Released') : 'Inactive');
        return;
      }
      window.forgePublishInt(d.channel, on ? d.pressed : d.released);
    }
    hold.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      hold.setPointerCapture(e.pointerId);
      set(true);
    });
    for (const event of ['pointerup', 'lostpointercapture', 'pointercancel', 'blur'])
      hold.addEventListener(event, () => set(false));
    for (const event of ['keydown', 'keyup'])
      hold.addEventListener(event, (e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          set(event === 'keydown');
        }
      });
    window.addEventListener('blur', () => set(false));
  }
  panel.append(live);
  if (!host) document.body.append(panel);
  return (name, value) => {
    for (const [channel, field] of fields) if (channel === name) field.value = value;
    live.textContent = name + ' = ' + value;
  };
}
const css = `
.forge-controls{box-sizing:border-box;width:min(460px,94vw);margin:14px auto;padding:10px 14px;background:#232932;color:#edf1f8;border:1px solid #424b57;border-radius:12px;font:13px system-ui}
.forge-controls summary{cursor:pointer;font-weight:600}
.forge-controls div{display:flex;align-items:center;gap:6px;margin-top:8px;flex-wrap:wrap}
.forge-controls span{flex:1;overflow-wrap:anywhere;min-width:76px}
.forge-controls :is(input,button,select){box-sizing:border-box;color:inherit;background:#323d4b;border:1px solid #536274;border-radius:6px;padding:6px 9px;font:inherit;max-width:45%}
.forge-controls input{width:98px}
.forge-controls button{cursor:pointer;touch-action:none}
.forge-controls button:hover{background:#46566a}
.forge-controls button[aria-pressed=true],.forge-controls button:active{background:#146568}
.forge-controls output{display:block;color:#9eded8;margin-top:8px;overflow-wrap:anywhere}
`;
module.exports = { peripherals, controls, css };
