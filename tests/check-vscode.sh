#!/bin/sh
# Set CODE to the VS Code executable, e.g. /Applications/Visual Studio Code.app/Contents/MacOS/Code
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/UI/.vscode"
brand=device
if [ "${1:-}" = legacy ]; then brand=lvgl; fi
echo "$brand" > "$work/UI/.forge-test"
mkdir "$work/UI/components"
echo '<import src="components/item.forge.html"/><screen><Item/></screen>' > "$work/UI/index.html"
echo '<component name="Item"><div style="background-color: #60F3D0"/></component>' > "$work/UI/components/item.forge.html"
echo '{"autoPreview":true}' > "$work/UI/$brand-forge.json"
echo '{"version":"2.0.0","tasks":[{"label":"Build UI","type":"'"$brand"'Forge","group":{"kind":"build","isDefault":true},"problemMatcher":[]}]}' > "$work/UI/.vscode/tasks.json"
"${CODE:?Set CODE to the VS Code application executable}" --user-data-dir="$work/profile" \
  --extensions-dir="$work/extensions" --disable-extensions --skip-welcome --skip-release-notes \
  --disable-workspace-trust --extensionDevelopmentPath="$PWD" \
  --extensionTestsPath="$PWD/tests/vscode.cjs" "$work/UI"
