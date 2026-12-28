"""Package the compiled Windows app. Run npm run build first."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

app = Path(__file__).resolve().parents[1]
repo = app.parent
output = app / "release" / "GitGudSaveAnalyzer-Windows.zip"
output.parent.mkdir(exist_ok=True)
if not (app / "dist/index.html").is_file():
    raise SystemExit("Missing dist/index.html. Run npm run build first.")

files = [repo / name for name in ("GitGudSaveAnalyzer.exe", "README.md", "LICENSE")]
files.extend(app / name for name in (
    "local-server.cjs", "vic3_melt.py", "rakaly.dll", "LICENSE-librakaly.txt",
    "setup-and-run.ps1", "run-local-server.bat",
))
files.extend(p for p in (app / "dist").rglob("*") if p.is_file())
with ZipFile(output, "w", compression=ZIP_DEFLATED) as archive:
    for path in sorted(files):
        archive.write(path, "GitGudSaveAnalyzer/" + path.relative_to(repo).as_posix())
print(output)
