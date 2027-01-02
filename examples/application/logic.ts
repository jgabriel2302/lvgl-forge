export const session = createStore({ busy: false, saved: 0 });
export const device = defineService('device', { apply: command<number, number>() });
export function clamp(value: number) {
  return Math.max(0, Math.min(100, value));
}
