#!/usr/bin/env python3
import argparse
import csv
import json
import unicodedata
from pathlib import Path


def normalize_title(value: str) -> str:
    text = unicodedata.normalize("NFKC", value or "")
    for dash in ("‐", "‑", "‒", "–", "—"):
        text = text.replace(dash, "-")
    return " ".join(text.split()).strip().lower()


def read_rows(csv_path: Path):
    with csv_path.open("r", encoding="utf-8-sig", newline="") as handle:
        yield from csv.DictReader(handle)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Build a normalized title->metafield map from a Shopify product CSV."
    )
    parser.add_argument("--csv", required=True, dest="csv_path", help="Input Shopify CSV path")
    parser.add_argument("--output", required=True, help="Output JSON path")
    parser.add_argument(
        "--title-column",
        default="Title",
        help="CSV column containing the product title",
    )
    parser.add_argument(
        "--detail-column",
        default="Detail Hightlights (product.metafields.custom.detail_hightlights)",
        help="CSV column for Detail Hightlights",
    )
    parser.add_argument(
        "--fit-column",
        default="Clothing Fit (product.metafields.custom.clothing_features)",
        help="CSV column for Clothing Fit",
    )
    args = parser.parse_args()

    csv_path = Path(args.csv_path)
    output_path = Path(args.output)
    items = []
    seen = set()

    for row in read_rows(csv_path):
        title = (row.get(args.title_column) or "").strip()
        if not title:
            continue

        key = normalize_title(title)
        if key in seen:
            continue
        seen.add(key)

        items.append(
            {
                "title": title,
                "detail_hightlights": (row.get(args.detail_column) or "").strip(),
                "clothing_fit": (row.get(args.fit_column) or "").strip(),
            }
        )

    output_path.write_text(
        json.dumps(items, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"Wrote {len(items)} products to {output_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
