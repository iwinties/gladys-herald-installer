# Herald Installer for Gladys Assistant

Install [Herald](https://github.com/iwinties/herald) on Samsung and LG TVs from
[Gladys Assistant](https://gladysassistant.com), and keep it up to date. The
[Herald integration](https://github.com/iwinties/gladys-herald) then shows
notifications, questions and cameras on the TV.

- **Samsung** TVs of 2018 or newer
- **LG** TVs with webOS 22 or newer, with daily renewal of their Developer Mode
- **Check a TV** finds what is still missing before you install

Requires Gladys 5.3 or newer. Step by step:
[English](docs/en.md) · [Français](docs/fr.md).

## How it works

The image contains the two installers that the Herald project releases, for
[Samsung](https://github.com/iwinties/herald/tree/main/tizen/installer) and
[LG](https://github.com/iwinties/herald/tree/main/webos/installer), unchanged. This
integration starts them when they are needed and turns the buttons of Gladys into
requests to them.

They listen on 127.0.0.1 inside the container only, because they hold the signing
certificate and the keys of your TVs. Those stay in the integration's `/data` volume,
readable by the integration only, and are never logged or sent to Gladys. The
installers do not receive the integration's access to Gladys.

## Development

```bash
npm install
npm test
npm run lint
npm run format:check
```

Check manifest changes with the
[store validator](https://github.com/GladysAssistant/integration-store).

| File               | Role                                           |
| ------------------ | ---------------------------------------------- |
| `src/app.js`       | The actions, and what they answer              |
| `src/installer.js` | Runs an installer and sends it requests        |
| `src/samsung.js`   | Samsung: certificate, checks and problems      |
| `src/lg.js`        | LG: Developer Mode key, checks and problems    |
| `Dockerfile`       | The versions of the installers are chosen here |

Releases run from the **Release** workflow, which updates the version, the
changelog and the image tag. The first one is a `minor` release, 0.1.0.

## License

[Apache-2.0](LICENSE)
