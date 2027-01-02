# Device Forge release process

The root package supplies the CLI, browser preview, compiler, MCP server and starter types. The standalone initializer ships its own four templates and depends only on Node. Both versions must match because each generated project pins the compiler.

## Rehearse

1. Update both package manifests, the root lockfile and README. Use a reviewed pull request into main.
2. Run `npm ci --ignore-scripts`, `npm test`, `npm run test:native`, `npm run pack:release` and `npm run test:packages`. Smoke tests install both local tarballs in a temporary directory, exercise both entry points and typecheck TSX. npm still needs access to TypeScript or its cache.
3. Run `npm run vsix -- --out dist/device-forge-1.0.0.vsix` with the release version. Inspect the archives with `tar -tzf` and `unzip -l`. Test a fresh project before public distribution.
4. After merge, manually run **Release Device Forge** on main. Download the distribution artifact and check `sha256sum --check SHA256SUMS`. Manual runs only build artifacts.

## First publication

Check that you control the npm names and are logged in to the correct account with two-factor authentication. Configure the GitHub **npm** environment with required owner review and restrict deployments to release tags. For names without a trusted publisher, bootstrap from the approved main artifact. The following commands are **public, irreversible release steps**. Only run them after release approval.

```sh
npm whoami
npm publish ./device-forge-1.0.0.tgz --access public
npm publish ./create-device-forge-1.0.0.tgz --access public
```

For each package, configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for GitHub Actions, owner `jgabriel2302`, repository `device-forge`, workflow `release.yml`, environment `npm`, with direct publishing allowed. No npm token is stored in this repository. Restrict token publishing after verifying the connection.

## Release automation

Publish a stable GitHub Release tagged `v1.0.0` at the same approved commit. Subsequent versions follow the same tag pattern. The workflow checks ancestry and version, tests and packages, then publishes via OIDC after environment approval. The compiler goes first. An existing version is accepted only when its registry SHA-512 matches the exact tarball. On mismatch, stop and investigate. Never replace published versions. For a partial run, retry the failed jobs with the original artifacts.

The assets job attaches both tarballs, checksums, a VSIX and a Homebrew formula to the release. Copy the reviewed formula into a Homebrew tap separately and test it before advertising brew installation.

Marketplace publishing is off by default. To enable it, first verify publisher ownership on both marketplaces, set protected environment `extensions` secrets `VSCE_PAT` and `OVSX_PAT` and enable the repository variable `PUBLISH_EXTENSIONS=true`. No keys are needed for a rehearsal.
