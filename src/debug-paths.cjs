'use strict';
const path = require('node:path');

// VS Code expands values, but some adapters compare source map keys literally.
function resolveMap(root, map) {
  function expand(name) {
    if (typeof name !== 'string' || !name.startsWith('${workspaceFolder}/')) return name;
    return path.resolve(root, name.slice('${workspaceFolder}/'.length));
  }
  return Object.fromEntries(
    Object.entries(map).map(([compiled, editor]) => [
      expand(compiled),
      typeof editor === 'object' && editor?.editorPath
        ? { ...editor, editorPath: expand(editor.editorPath) }
        : expand(editor),
    ]),
  );
}
module.exports = { resolveMap };
