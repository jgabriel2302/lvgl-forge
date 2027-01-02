# Contributing to Device Forge

Start with the [issue forms](https://github.com/jgabriel2302/device-forge/issues/new/choose). Search open and closed issues first. For a language change, show a small TSX example and the behavior you expect in preview and on the target. For a bug, include the smallest reproduction you can share. Remove credentials, device IDs and personal telemetry.

## Make a change

1. Fork the repository and create a topic branch from `main`. Use a short name such as `fix/encoder-delta` or `docs/service-example`.
2. Install Node.js 22, run `npm ci`, then run `npm test`. Some tests use a C/C++ toolchain. Set `JSMN_INCLUDE` to a directory containing jsmn.h for optional JSON coverage.
3. Keep board drivers and product-specific code in the application. For compiler changes, cover an accepted input, an invalid input, the C output and the preview. Document the supported subset in English.
4. Run `node src/cli.cjs validate examples/level.tsx` and `npm run compile:example`. For native changes, follow [the native check](README.md#optional-native-check). State which tests ran on hardware.
5. Open a PR targeting `main`. Include the issue link, reasoning and test results. Keep artifacts, local configuration and generated builds out of the diff.

## Review and triage

The owner reviews contributions. Resolve review threads and request another review when you push updates. Submit changes to the [wiki source](docs/wiki/Home.md) through the same process.

Choose a type (bug, enhancement or documentation) and an area. Maintainers use **needs triage** for new reports, **needs reproduction** for missing evidence and **ready** for actionable work. Milestones group planned work without promising release dates.

## Update the GitHub wiki

Edit the Markdown files in [docs/wiki](docs/wiki/Home.md) and include navigation changes in [_Sidebar.md](docs/wiki/_Sidebar.md). Use flat filenames such as `Getting-started.md` and relative links such as `[Getting started](Getting-started.md)`. Run `node --test tests/wiki.test.cjs` before submitting a PR.

After merge to main, [Publish wiki](https://github.com/jgabriel2302/device-forge/actions/workflows/wiki.yml) renders internal links, removes redundant titles and pushes only changed content. The protected branch is the source of truth. Direct edits to a managed page can be overwritten. Removing a source page removes its marked wiki copy. Unmanaged pages with other names are left alone.

If publication fails, inspect the run log and re-run the workflow after fixing the cause. The job always reads the latest main revision.
