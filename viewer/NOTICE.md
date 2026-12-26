# Notice of Upstream Code & Modifications

The files in this `viewer/` directory are derived from **ShinyScenarioViewer** (v1.1):

- **Upstream Repository**: https://github.com/AsaHikari/ShinyScenarioViewer
- **Upstream License**: GNU Affero General Public License v3.0 only (`AGPL-3.0-only`), full text in [`LICENSE`](./LICENSE) and repository root [`../LICENSE`](../LICENSE).
- **Third-Party Libraries (`lib/`)**: Bundled as distributed by upstream ShinyScenarioViewer (`pixi.js`, `pixi-sound.js`, `pixi-spine.umd.js`, `gsap.min.js`, `PixiPlugin.min.js`, `fontfaceobserver.js`).
- **Game Assets Exclusion**: No game assets (`viewer/assets/`) are included in this repository.

## Modifications by ShinyCommu Maker (シャニマスコミュ制作器)

- **2026-12-26** — `viewer/main.js`:
  - Added native `chapterPopup` metadata resolution (URL parameters > scenario JSON `chapterPopup` > `ScenarioMetaIndex.js`) so exported scenarios display Chapter Title Popups out of the box.
  - Added `iconAsset` relative-path support for card art / custom popup icons alongside `cardId`.
  - Added graceful fallback to `./config.example.json` when `./config.json` is absent.
- **2026-12-26** — `viewer/scripts/EventTitlePopup.js`:
  - Updated `_addCardIcon()` to cleanly aspect-fill (`cover`) center-crop non-100x100 card arts and custom uploaded images into the 96x96 rounded slot while preserving 1:1 native pixel sizing for original 96–100px icons.
  - Hardened `destroy()` and `_playSweeps()` to recursively kill nested GSAP tweens (sweep effects and infinite sparkle pulses) before destroying PIXI children, preventing mid-animation teardown crashes and tween leaks.
  - Added compact centered layout (300–420px adaptive width) when no card icon is supplied, avoiding an empty left icon gutter.
- **2026-12-26** — `viewer/scripts/EffectLayer.js`:
  - Hardened `_parseColor()` to accept CSS `#RRGGBB`, `0xRRGGBB`, and raw `RRGGBB` strings (plus numeric values) cleanly instead of returning `NaN` on `#`-prefixed hex colors.
  - Updated `control()` to cleanly replace an existing graphic for the same `label` whenever an explicit new `target` is provided (so switching colors/alphas on reused labels works reliably).
