# Changelog

## [Unreleased]

## [0.1.4] - 2026-12-31

### Changed

- **Check a TV** on Samsung now shows the TV's Tizen version and whether Herald is already
  answering on port `7979` (along with the installed version when reachable).
- **Install on a Samsung TV** now shows the installed Herald version and a short,
  privacy-safe diagnostic line when Herald installs cleanly but does not answer right away
  or the TV refuses automatic launch.
- **Installed TVs** now preserves the latest Samsung launch diagnostic alongside automatic
  update status while keeping LG status and update warnings unchanged.
- Samsung installer 0.1.8 (adds typed port `7979` reachability probes, preserves package
  installs on launch rejection or timeout, and tightens platform and port checks) and LG
  installer 0.1.11 (stricter `.ipk` control validation).

## [0.1.3] - 2026-12-30

### Changed

- Fixed the Samsung sign-in instructions and field wording: Samsung sends its sign-in
  response in the background rather than in the `http://localhost:4794/signin/callback`
  address bar.
- Pasting only the bare `http://localhost:4794/signin/callback` address now shows a clear
  message in English or French pointing to the step by step guide.
- Samsung installer 0.1.6: accepts `Copy as cURL`, `Copy as fetch`, PowerShell, raw POST
  bodies, and Form Data rows pasted from browser developer tools, and adds
  `herald-tizen-installer cert capture`.

## [0.1.2] - 2026-12-26

### Changed

- Anything still to do or that went wrong shows in red, and only in your language. Green
  now means that a TV is ready or that Herald is installed.
- An empty field is asked for in plain words, instead of `fields.address: required`.
- **Check a TV** says that an LG TV is ready when it already shared its key.
- The links open the step by step guide itself, in English or French.
- The guides explain how to create the LG account, which is also the developer account.
- Samsung installer 0.1.5 and LG installer 0.1.10.

## [0.1.1] - 2026-12-22

### Changed

- LG installer 0.1.8: when Herald does not start after an LG TV was off, it now also
  tries to open it quietly. This needs Herald 0.2.5 or later on the TV.

## [0.1.0] - 2026-12-22

### Added

- Install Herald on Samsung and LG TVs, and uninstall it.
- Check a TV: find what is still missing before installing.
- Daily updates, and renewal of the Developer Mode of LG TVs.

[Unreleased]: https://github.com/iwinties/gladys-herald-installer/compare/v0.1.4...HEAD
[0.1.4]: https://github.com/iwinties/gladys-herald-installer/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/iwinties/gladys-herald-installer/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/iwinties/gladys-herald-installer/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/iwinties/gladys-herald-installer/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/iwinties/gladys-herald-installer/releases/tag/v0.1.0
