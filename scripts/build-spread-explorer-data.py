#!/usr/bin/env python3
"""Export the TPOT spread explorer's real-usage data as static files for the admin page.

The spread explorer (src/app/spread-explorer) reads precomputed files
instead of a live ClickHouse: one `meta.json` with the map, and word counts
sharded by CRC32(token) % shards so any typed word costs one small fetch.

    python3 scripts/build-spread-explorer-data.py \
      --explorer-data /path/to/spread-explorer/data \
      --tpot-meta /path/to/spread-explorer/network/data-tpot-map/meta.json \
      --regions /path/to/regions.json --out /path/to/export --version 2026-10-24

Sources (all local, the STLM workspace):
- `<explorer-data>/meta.json`: hex positions, accounts per hex, central accounts.
- `<tpot-meta>`: months and tweets per hex per month (denominators).
- `<regions>`: the 38 TPOT regions with labels and colours.
- ClickHouse `xyra.tpothex_word` (token, cell, ym, n), `xyra.tpothex_word_recent`
  for the vocabulary, `xyra.spread_handle` + `xyra.spread_hex` for anchors.

Output: `meta.json`, `vocab.json`, `handles.json.gz`, `words/<shard>.json.gz`.
The export names real accounts (central accounts per hex, handles for anchors),
and is served through the unlisted page's cached API: never commit it or put it in `public/`.
"""

from __future__ import annotations

import argparse
import gzip
import json
import urllib.parse
import urllib.request
import zlib
from pathlib import Path

REPS_PER_HEX = 8
VOCAB_SIZE = 30000
PHRASE_VOCAB_SIZE = 30000


def query(url: str, sql: str, fmt: str = "JSONCompact"):
    raw = urllib.request.urlopen(urllib.request.Request(url, data=(sql + " FORMAT " + fmt).encode()), timeout=3600)
    return raw


def rows(url: str, sql: str) -> list[list]:
    return json.loads(query(url, sql).read())["data"]


def shard_of(token: str, shards: int) -> int:
    return zlib.crc32(token.encode("utf-8")) % shards


def write_gz(path: Path, obj) -> int:
    data = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    path.write_bytes(gzip.compress(data, 6))
    return len(data)


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--explorer-data", type=Path)
    p.add_argument("--tpot-meta", type=Path)
    p.add_argument("--regions", type=Path)
    p.add_argument("--out", required=True, type=Path)
    p.add_argument("--version", help="an identifier for this export, shown on the page")
    p.add_argument("--clickhouse", default="http://127.0.0.1:18123")
    p.add_argument("--shards", type=int, default=4096)
    p.add_argument("--skip-words", action="store_true", help="only rebuild meta, vocab and handles")
    p.add_argument("--include-phrases", action="store_true", help="also export 2-gram and 3-gram shards from xyra.tpothex_phrase")
    p.add_argument("--phrases-only", action="store_true", help="only export phrases/ shards and phrases_vocab.json (using meta.json or --tpot-meta)")
    p.add_argument("--min-phrase-uses", type=int, default=500, help="minimum total uses for a 2- or 3-gram phrase to be exported")
    args = p.parse_args()

    if args.phrases_only:
        meta_path = args.out / "meta.json"
        if meta_path.exists():
            meta = json.loads(meta_path.read_text())
            months = meta["months"]
            hexes = len(meta["hex"]["x"])
        elif args.tpot_meta:
            tpot = json.loads(args.tpot_meta.read_text())
            months = [m for m in tpot["months"]]
            hexes = len(tpot["hex"]["x"])
        else:
            raise SystemExit("--phrases-only needs either <out>/meta.json or --tpot-meta")
        at = {int(m.replace("-", "")): i for i, m in enumerate(months)}
        args.out.mkdir(parents=True, exist_ok=True)
        export_phrases(args.clickhouse, args.out, hexes, at, args.shards, args.min_phrase_uses)
        return

    if not (args.explorer_data and args.tpot_meta and args.regions and args.version):
        raise SystemExit("--explorer-data, --tpot-meta, --regions, and --version are required unless --phrases-only is set")

    explorer = json.loads((args.explorer_data / "meta.json").read_text())
    tpot = json.loads(args.tpot_meta.read_text())
    regions = json.loads(args.regions.read_text())
    hx = explorer["hex"]
    hexes = len(hx["x"])
    if len(tpot["hex"]["x"]) != hexes or tpot["hex"]["x"][:5] != hx["x"][:5]:
        raise SystemExit("the explorer map and the tpot-map meta have different hexes")
    if len(regions["hex_region"]) != hexes:
        raise SystemExit("regions.json is for a different map")
    months = [m for m in tpot["months"]]
    at = {int(m.replace("-", "")): i for i, m in enumerate(months)}

    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "words").mkdir(exist_ok=True)

    meta = {
        "version": args.version,
        "months": months,
        "hex": {
            "x": hx["x"], "y": hx["y"], "size": hx["size"], "accounts": hx["accounts"], "ca": hx["ca"],
            # central accounts: handle and whether they are in the Community Archive; no ids
            "reps": [[{"handle": r["handle"], "ca": bool(r.get("ca"))} for r in reps[:REPS_PER_HEX]] for reps in hx["reps"]],
        },
        "tweets": tpot["tweets"],
        "tweets_off_map": tpot["tweets_off_map"],
        "hex_region": regions["hex_region"],
        "hex_terms": regions.get("hex_terms", [[] for _ in range(hexes)]),
        "regions": [{k: r[k] for k in ("id", "name", "short", "note", "family", "accounts", "hexes", "x", "y", "reps", "terms", "colour", "colour_dark") if k in r}
                    for r in regions["regions"]],
        "accounts": explorer["accounts"],
        "shards": args.shards,
        "caveats": explorer["caveats"] + ["words: whole tokens, URLs and @mentions removed, one count per tweet; 1–3 word phrases"],
    }
    (args.out / "meta.json").write_text(json.dumps(meta, separators=(",", ":"), ensure_ascii=False))
    print(f"meta.json: {hexes} hexes, {len(months)} months, {len(meta['regions'])} regions")

    vocab = rows(args.clickhouse, f"""SELECT token, sum(n) s FROM xyra.tpothex_word_recent WHERE cell < {hexes}
        GROUP BY token ORDER BY s DESC LIMIT {VOCAB_SIZE}""")
    (args.out / "vocab.json").write_text(json.dumps([[t, int(s)] for t, s in vocab], separators=(",", ":"), ensure_ascii=False))
    print(f"vocab.json: {len(vocab)} tokens")

    handles = rows(args.clickhouse, """SELECT lower(h.handle), x.hex, x.x, x.y FROM xyra.spread_handle h
        INNER JOIN xyra.spread_hex x ON x.author_id = h.author_id""")
    write_gz(args.out / "handles.json.gz", {h: [int(c), round(float(x), 4), round(float(y), 4)] for h, c, x, y in handles})
    print(f"handles.json.gz: {len(handles)} handles")

    if args.skip_words:
        return
    # one pass over the word table, grouped per token and ordered by shard, so each shard file is written once
    ym_lo, ym_hi = min(at), max(at)
    sql = f"""SELECT CRC32(token) % {args.shards} s, token, groupArray((cell, ym, n))
        FROM xyra.tpothex_word WHERE ym >= {ym_lo} AND ym <= {ym_hi} GROUP BY s, token ORDER BY s, token"""
    stream = query(args.clickhouse, sql, "JSONCompactEachRow")
    current, shard, tokens, raw_bytes = -1, {}, 0, 0
    written = [0] * args.shards

    def flush() -> None:
        nonlocal raw_bytes
        if current >= 0:
            raw_bytes += write_gz(args.out / "words" / f"{current:04d}.json.gz", shard)
            written[current] = len(shard)

    for line in stream:
        s, token, triples = json.loads(line)
        s = int(s)
        if s != current:
            flush()
            current, shard = s, {}
        flat = []
        for cell, ym, n in triples:
            cell, i = int(cell), at[int(ym)]
            if cell >= hexes:
                cell = hexes                                   # off-map accounts: counted in the total only
            flat.extend((cell, i, int(n)))
        shard[token] = flat
        tokens += 1
    flush()
    for s in range(args.shards):                              # every shard exists, so a miss is "unknown word", not "missing file"
        if not written[s]:
            write_gz(args.out / "words" / f"{s:04d}.json.gz", {})
    size = sum(f.stat().st_size for f in (args.out / "words").glob("*.json.gz"))
    print(f"words: {tokens} tokens in {args.shards} shards, {size / 1e6:.0f} MB gzipped ({raw_bytes / 1e6:.0f} MB raw), largest shard {max(written)} tokens")
    if args.include_phrases:
        export_phrases(args.clickhouse, args.out, hexes, at, args.shards, args.min_phrase_uses)


PHRASE_STOPWORDS = (
    "the", "to", "of", "and", "a", "in", "is", "it", "for", "you", "i", "that",
    "on", "my", "with", "this", "be", "are", "not", "have", "at", "as", "but",
    "we", "was", "they", "so", "from", "or", "by", "an", "if", "me", "all",
    "just", "can", "do", "out", "up", "like", "about", "what", "your", "more",
    "no", "when", "will", "one", "there", "get", "would", "who", "their", "has",
    "he", "she", "his", "her", "our", "us", "them", "its", "how", "than",
    "into", "only", "some", "could", "time", "been", "now", "also", "very",
    "much", "too", "then", "even", "back", "still", "well", "way", "here",
    "make", "know", "think", "see", "want", "go", "going", "really", "people",
    "good", "new", "most", "any", "over", "other", "first", "because", "after",
    "where", "should", "being", "did", "had", "were", "don", "t", "s", "m",
    "re", "ve", "ll", "d", "ain", "isn", "wasn", "aren", "weren", "didn",
    "doesn", "haven", "hasn", "wouldn", "couldn", "shouldn", "won",
)
# Apostrophe-split fragments that produce noisy pseudo-phrases like "don t", "it s".
CONTRACTION_FRAGMENTS = (
    "s", "t", "m", "d", "re", "ve", "ll", "don", "doesn", "didn", "isn",
    "aren", "wasn", "weren", "won", "wouldn", "couldn", "shouldn", "haven",
    "hasn",
)


def export_phrases(
    clickhouse: str,
    out_dir: Path,
    hexes: int,
    at: dict[int, int],
    shards: int,
    min_uses: int,
) -> None:
    """Export 2-gram and 3-gram shards from xyra.tpothex_phrase plus phrases_vocab.json."""
    (out_dir / "phrases").mkdir(exist_ok=True)
    ym_lo, ym_hi = min(at), max(at)
    sw_sql = ",".join(f"'{w}'" for w in PHRASE_STOPWORDS)
    frag_sql = ",".join(f"'{w}'" for w in CONTRACTION_FRAGMENTS)
    clean_pred = (
        f"NOT arrayAll(w -> has([{sw_sql}], w), splitByChar(' ', phrase)) "
        f"AND NOT arrayExists(w -> has([{frag_sql}], w), splitByChar(' ', phrase))"
    )
    qualifying = f"""
        SELECT phrase FROM xyra.tpothex_phrase
        WHERE ym >= {ym_lo} AND ym <= {ym_hi} AND {clean_pred}
        GROUP BY phrase HAVING sum(n) >= {min_uses}
    """

    vocab = rows(clickhouse, f"""
        SELECT phrase, sum(n) s
        FROM xyra.tpothex_phrase
        WHERE cell < {hexes} AND ym >= 202401 AND ym <= {ym_hi}
          AND phrase IN ({qualifying})
        GROUP BY phrase ORDER BY s DESC LIMIT {PHRASE_VOCAB_SIZE}
    """)
    (out_dir / "phrases_vocab.json").write_text(
        json.dumps([[t, int(s)] for t, s in vocab], separators=(",", ":"), ensure_ascii=False)
    )
    print(f"phrases_vocab.json: {len(vocab)} phrases", flush=True)

    current, shard, count, raw_bytes = -1, {}, 0, 0
    written = [0] * shards

    def flush() -> None:
        nonlocal raw_bytes
        if current >= 0:
            raw_bytes += write_gz(out_dir / "phrases" / f"{current:04d}.json.gz", shard)
            written[current] = len(shard)

    batch_size = 256
    for lo in range(0, shards, batch_size):
        hi = min(shards - 1, lo + batch_size - 1)
        sql = f"""
            SELECT CRC32(phrase) % {shards} s, phrase, groupArray((cell, ym, n))
            FROM xyra.tpothex_phrase
            WHERE ym >= {ym_lo} AND ym <= {ym_hi}
              AND CRC32(phrase) % {shards} BETWEEN {lo} AND {hi}
              AND phrase IN (
                SELECT phrase FROM xyra.tpothex_phrase
                WHERE ym >= {ym_lo} AND ym <= {ym_hi}
                  AND CRC32(phrase) % {shards} BETWEEN {lo} AND {hi}
                  AND {clean_pred}
                GROUP BY phrase HAVING sum(n) >= {min_uses}
              )
            GROUP BY s, phrase
            ORDER BY s, phrase
            SETTINGS max_bytes_before_external_group_by = 3000000000,
                     max_bytes_before_external_sort = 3000000000
        """
        stream = query(clickhouse, sql, "JSONCompactEachRow")
        for line in stream:
            s, phrase, triples = json.loads(line)
            s = int(s)
            if s != current:
                flush()
                current, shard = s, {}
            flat = []
            for cell, ym, n in triples:
                cell, i = int(cell), at[int(ym)]
                if cell >= hexes:
                    cell = hexes
                flat.extend((cell, i, int(n)))
            shard[phrase] = flat
            count += 1
        flush()
        current, shard = -1, {}
        print(f"  shards {lo:04d}..{hi:04d} done ({count} phrases so far)", flush=True)
    for s in range(shards):
        if not written[s]:
            write_gz(out_dir / "phrases" / f"{s:04d}.json.gz", {})
    size = sum(f.stat().st_size for f in (out_dir / "phrases").glob("*.json.gz"))
    print(f"phrases: {count} phrases (min_uses>={min_uses}) in {shards} shards, {size / 1e6:.0f} MB gzipped ({raw_bytes / 1e6:.0f} MB raw), largest shard {max(written)} phrases", flush=True)


if __name__ == "__main__":
    main()
