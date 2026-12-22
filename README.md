# Exiled Exchange 2 Modernized

A community fork of [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2), focused on a more immersive Path of Exile 2 price-checking experience, with Linux support.

## Features

- Dark fantasy interface with translucent panels, compact controls and themed settings.
- Draggable price checker, compact results, account names and corruption status.
- Hover a listing to preview its cached item data; click to pin multiple draggable comparison cards.
- Modifier tiers, crafting status indicators, empty affix slots when known, and pseudo totals.
- Lowest and median asking prices for the displayed sample; not an appraisal or guaranteed sale price.
- Existing Exiled Exchange 2 trade search behavior and rate limiting.

## Installation

Download builds from [this fork's releases](https://github.com/anions123/Exiled-Exchange-2-Modernized/releases). The Linux build uses X11/XWayland, as in upstream. The Windows installer and Linux AppImage are built independently of upstream releases. No release is available until the first tested build is published.

This is an unofficial Path of Exile 2 tool, not affiliated with Grinding Gear Games. Upstream documentation and the original project remain available [here](https://github.com/Kvan7/Exiled-Exchange-2).

## Development and updates

Based on upstream v1.0.104. The initial local test build was 0.1.0. Stable Modernized releases start independently at 2.0.0 to avoid inherited upstream tags. Its updater points exclusively to this fork. It downloads updates when available but installs them only when requested. A merge from upstream does not publish an update.

```bash
cd renderer && npm ci && npm run build
cd ../main && npm ci && npm run build
npm run package -- --publish never
```

See [DEVELOPING.md](DEVELOPING.md) for upstream development details.

To release: test the changes, run `npm version <version> --no-git-tag-version --prefix main`, merge to the fork's default branch, then manually run **Modernized build and release** in GitHub Actions with the publish checkbox enabled. A test build can be run with publish unchecked. Review changes from the upstream remote before merging them.

## Credits and license

Based on [Exiled Exchange 2](https://github.com/Kvan7/Exiled-Exchange-2) by Kvan7 and its contributors, itself based on [Awakened PoE Trade](https://github.com/SnosMe/awakened-poe-trade). Preserves the original [license](LICENSE). Thanks to the upstream contributors and their dependencies, including poe.ninja, libuiohook and electron-overlay-window.
