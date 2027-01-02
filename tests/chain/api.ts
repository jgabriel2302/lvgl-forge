export const api = defineService('chain', {
  lookup: command<void, number>(),
  read: command<number, boolean>(),
});
