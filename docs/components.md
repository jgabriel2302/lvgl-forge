# Local component packages

Use `device-forge components` in the UI project root to share versioned TSX components between screens. The manager runs offline and never executes package code. Commit the local package sources and `device-forge.components.lock.json`. On a fresh checkout, run `device-forge components install` before compiling.

## Example

Create `packages/Mark/forge-component.json` and `packages/Mark/Mark.tsx`.

```json
{ "name": "Mark", "version": "1.0.0", "entry": "Mark.tsx" }
```

```tsx
export default function Mark({}) {
  return <label>Ready</label>
}
```

Create `packages/Panel/forge-component.json` and `packages/Panel/Panel.tsx`. Declare dependencies by sibling directory name and exact version. Use the same relative import path in source and installed copies.

```json
{
  "name": "Panel",
  "version": "1.0.0",
  "entry": "Panel.tsx",
  "dependencies": { "Mark": "1.0.0" }
}
```

```tsx
import Mark from "../Mark/Mark.tsx"
export default function Panel({}) {
  return <Mark />
}
```

```sh
device-forge components add ./packages/Panel
device-forge components list
device-forge components verify
```

In `index.tsx`, import the installed entry.

```tsx
import Panel from "./components/Panel/Panel.tsx"
export default function App() {
  return <screen><Panel /></screen>
}
```

Use `device-forge validate index.tsx` to check the application and its imports. Package verification checks the dependency graph and file integrity. The compiler checks TSX syntax and supported language features.

## Lifecycle

- `add <directory>` installs the package and dependencies under `components/<name>/`. The lock records each package's project-relative source, exact version, entry, direct dependency status, dependencies and SHA-256 integrity over sorted filenames and file bytes.
- `list` reports installed and missing packages with import paths. `verify` also fails on missing copies.
- `install` restores missing directories from locked sources. All commands reject changes to locked sources and installed files. Restore unexpected edits from version control before retrying. Review lock changes alongside source changes, as the lock provides no signature of origin.
- `remove Panel` drops a direct requirement and prunes unused dependencies. To keep Mark independently, add it directly first. Remove imports from your own screens separately.
- To upgrade, remove the direct packages that depend on the old version **before** editing the sources, update versions and dependency declarations, then add the packages again. Only one version per package name can be installed.

Keep packages in flat directories inside the project, outside `components/`. Use forward slashes. Names and directory segments start with an ASCII letter followed by up to 63 ASCII letters, digits, underscores or hyphens. Versions use three numeric segments. Each package contains only the manifest and files with simple names ending in `.tsx`, `.jsx` or `.ts`. Entries use `.tsx` or `.jsx`. The manager rejects script fields, directory traversal, links, dependency cycles, case collisions and conflicting destinations. Run one installation at a time.

For automation, run `device-forge components verify --json`. Successful commands return a JSON object with `lockfile` and `components` on standard output. With `--json`, errors return an `error` string on standard error and a nonzero exit code. The component commands reject `--dry-run` before making any changes. Use `list` or `verify` to inspect a project without writing.
