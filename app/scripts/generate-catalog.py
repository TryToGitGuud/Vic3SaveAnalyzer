"""Build the offline analyzer catalog from installed Victoria 3 and Tyrone MP data."""
import argparse
import json
import re
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
FIELDS = re.compile(r'\b(group|law_group_category|icon|texture|era|category|parent)\s*=\s*"?([\w./-]+)')
ENTRY = re.compile(r'(?m)^\s*(?:(REPLACE|INJECT_OR_CREATE|INJECT|REMOVE):)?([\w.-]+)\s*=\s*\{')
LABEL = re.compile(r'^\s*([\w.-]+):\d*\s*"((?:\\.|[^"\\])*)"')


def definitions(roots, folder):
    files = {}
    for root in roots:
        for path in (root / "common" / folder).glob("*.txt"):
            files[path.name] = path  # A mod shadows the entire file of the same name.
    result = {}
    for _, path in sorted(files.items()):
        text = re.sub(r"#[^\n]*", "", path.read_text(encoding="utf-8-sig"))
        # Remove nested triggers, modifiers and AI weights before reading direct fields.
        start = 0
        while match := ENTRY.search(text, start):
            mode, key = match.groups()
            depth = 1
            start = match.end()
            field_start = start
            chunks = []
            for token in re.finditer(r'"(?:\\.|[^"\\])*"|[{}]', text[start:]):
                if token[0] == "{":
                    if depth == 1:
                        chunks.append(text[field_start:start + token.start()])
                    depth += 1
                elif token[0] == "}":
                    depth -= 1
                    if depth == 1:
                        field_start = start + token.end()
                    if depth == 0:
                        end = start + token.start()
                        chunks.append(text[field_start:end])
                        start = end + 1
                        break
            else:
                raise ValueError(f"Unclosed block {key} in {path}")
            fields = dict(FIELDS.findall(" ".join(chunks)))
            if mode == "REMOVE":
                result.pop(key, None)
            elif mode == "INJECT" or (mode == "INJECT_OR_CREATE" and key in result):
                if key in result:
                    result[key].update(fields)
            else:
                result[key] = fields
    return result


def localization(roots):
    labels = {}
    for root in roots:
        folder = root / "localization" / "english"
        files = sorted(folder.rglob("*.yml"), key=lambda p: ("replace" in p.parts, str(p)))
        for path in files:
            for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
                if match := LABEL.match(line):
                    labels[match[1]] = match[2].replace('\\"', '"')
    return labels


def catalog(*roots):
    labels = localization(roots)

    def label(key):
        value = labels.get(key, "")
        for _ in range(4):
            if "$" not in value:
                break
            value = re.sub(r"\$([\w.-]+)\$", lambda m: labels.get(m[1], ""), value)
        value = re.sub(r"#[A-Za-z_]+ |#!", "", value)
        if not value or any(c in value for c in "[$@\\"):
            return re.sub(r"^(lawgroup|law|dyn_c|building)_", "", key).replace("_", " ").title()
        return value

    def icon(folder, path, key):
        for name in (Path(path).stem, key):
            if (APP / "public" / "vic3-assets" / folder / f"{name}.png").is_file():
                return name
        return "placeholder"

    groups = definitions(roots, "law_groups")
    laws = {}
    law_defs = definitions(roots, "laws")
    for key, fields in law_defs.items():
        if not key.startswith("law_"):
            continue
        group = fields["group"]
        category = groups[group]["law_group_category"].replace("_", " ").title()
        law_icon = icon("law-icons", fields.get("icon", ""), key[4:])
        parent = fields.get("parent")
        if law_icon == "placeholder" and parent in law_defs:
            law_icon = icon("law-icons", law_defs[parent].get("icon", ""), parent[4:])
        laws[key] = dict(label=label(key), group=group, groupLabel=label(group), category=category,
                         icon=law_icon)
    technologies = {}
    for key, fields in definitions(roots, "technology/technologies").items():
        technologies[key] = dict(label=label(key), category=fields["category"], era=fields["era"],
                                 icon=icon("tech-icons", fields.get("texture", ""), key))
    countries = {key: label(key) for key in labels
                 if re.fullmatch(r"[A-Z0-9]{3}|dyn_c_\w+", key)
                 and not key.endswith(("_ADJ", "_DESC", "_adj", "_desc"))}
    for root in roots:
        for path in (root / "common/dynamic_country_names").glob("*.txt"):
            for key in re.findall(r'(?m)^\s*name\s*=\s*"?([\w.-]+)', path.read_text(encoding="utf-8-sig")):
                if key in labels:
                    countries[key] = label(key)
    buildings = {key: label(key) for key in definitions(roots, "buildings") if key.startswith("building_")}
    for key in definitions(roots, "company_types"):
        if key.startswith("company_") and key in labels:
            buildings["building_" + key] = label(key)
    return dict(countries=countries, laws=laws, technologies=technologies, buildings=buildings)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("game", type=Path)
    parser.add_argument("tyrone", type=Path)
    args = parser.parse_args()
    for root in [args.game, args.tyrone]:
        if not (root / "common" / "laws").is_dir():
            parser.error(f"Missing common/laws in {root}")
    vanilla = catalog(args.game)
    mod = catalog(args.game, args.tyrone)
    lines = ["// Generated by scripts/generate-catalog.py. Edit the generator, then regenerate.",
             "import type { Catalog } from './catalog.ts'", ""]
    for name, data in [("vanilla", vanilla), ("tyrone", mod)]:
        print(name, {k: len(v) for k, v in data.items()})
        lines.append(f"export const {name}: Catalog = {{")
        for group, items in data.items():
            lines.append(f"  {group}: {{")
            if name == "tyrone":
                lines.append(f"    ...vanilla.{group},")
            for key, value in sorted(items.items()):
                if name == "tyrone" and vanilla[group].get(key) == value:
                    continue
                lines.append(f'    "{key}": {json.dumps(value, ensure_ascii=False)},')
            lines.append("  },")
        lines.extend(["}", ""])
    for group in vanilla:
        for key in sorted(vanilla[group].keys() - mod[group].keys()):
            lines.append(f'delete tyrone.{group}["{key}"]')
    (APP / "src/catalog.generated.ts").write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
