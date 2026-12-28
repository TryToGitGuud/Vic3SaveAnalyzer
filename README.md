# Vic3 Save Analyzer

Victoria 3 save stats analyzer made by TryToGitGud.

Open a save to compare players and inspect GDP, population, standard of living, literacy, debt, weekly finances, radicals, loyalists, laws, technology, states and buildings. Files are processed locally.

## Windows quick start

1. Download [GitGudSaveAnalyzer-Windows.zip](https://github.com/TryToGitGuud/Vic3SaveAnalyzer/releases/latest/download/GitGudSaveAnalyzer-Windows.zip) and extract the whole folder.
2. Run `GitGudSaveAnalyzer.exe` and keep the server window open.
3. Choose **Open save** in the browser at http://127.0.0.1:4173/ and select a `.v3`, a text gamestate, or a ZIP containing a gamestate.

The Windows x64 release includes the built interface. The launcher checks for Node.js LTS and Python 3 and uses winget to install missing runtimes. If winget is unavailable, install those runtimes manually. Close the server window when finished.

## Victoria 3 1.15.3

The **Data profile** field shows which catalog the analyzer selected from the save's mods and game rules. [Tyrone MP Official](https://steamcommunity.com/sharedfiles/filedetails/?id=3590043475) and its BETA share the mod catalog. Other mods use vanilla definitions with readable fallback labels.

| Profile | Laws | Technologies |
| --- | ---: | ---: |
| Vanilla | 148 | 179 |
| Tyrone MP | 296 | 184 |

Country names, law groups, technology eras and building labels come from the installed English game data used to generate the catalogs. Some dynamic names require in-game context. Missing icons use the parent law icon or a placeholder. National revenue uses the weekly income vector when available. The building budget shows only entries recorded in the building breakdown.

Binary saves are converted by `vic3_melt.py` using [librakaly v0.12.15](https://github.com/rakaly/librakaly/releases/tag/v0.12.15). Temporary files are removed after the local conversion. The original save stays unchanged.

## Development

Use Node.js 24 LTS and Python 3.10+ on Windows. The launcher builds a source checkout on first use. To build manually, run these commands from `app`.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
npm.cmd run lint
npm.cmd run build
npm.cmd run serve:local
```

To refresh the metadata, run the following command from `app` with the paths to the game data and Workshop item. Then rerun the tests and build. The generated catalog is checked in so end users do not need game files installed.

```powershell
python scripts/generate-catalog.py "PATH\Victoria 3\game" "PATH\workshop\content\529340\3590043475"
```

Run `python scripts/package-windows.py` after building to create `app/release/GitGudSaveAnalyzer-Windows.zip`.

## License

Source code is MIT licensed. Third-party assets and binaries retain their respective licenses. See `app/LICENSE-librakaly.txt` for the converter license. Victoria 3 graphics belong to Paradox Interactive.
