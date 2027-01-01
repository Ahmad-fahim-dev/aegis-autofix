#!/usr/bin/env python3
"""Parse bun.lock (JSONC) and print reverse-dependency chains for target packages."""
import json
import re
import sys
import collections

LOCKFILE = sys.argv[1] if len(sys.argv) > 1 else "bun.lock"
TARGETS = [
    "ws", "cross-spawn", "js-yaml", "lodash", "minimatch", "semver",
    "brace-expansion", "browserslist", "deepmerge-ts", "defu", "effect",
    "flatted", "picomatch", "source-map-js", "@babel/core",
    "@humanfs/node", "@isaacs/nonrecursive-glob-match",
    "baseline-browser-mapping", "engine.io",
]

raw = open(LOCKFILE).read()
# strip whole-line comments (lockfile header) and trailing commas
raw = re.sub(r"^\s*//.*$", "", raw, flags=re.M)
raw = re.sub(r",(\s*[}\]])", r"\1", raw)
data = json.loads(raw)
pkgs = data.get("packages", {})

rev = collections.defaultdict(set)
for name, meta in pkgs.items():
    deps = {}
    if isinstance(meta, list):
        for part in meta:
            if isinstance(part, dict):
                for key in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies"):
                    deps.update(part.get(key, {}))
    elif isinstance(meta, dict):
        for key in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies"):
            deps.update(meta.get(key, {}))
    for d, rng in deps.items():
        if d in TARGETS:
            rev[d].add(f"{name} <- {rng}")

for t in TARGETS:
    consumers = sorted(rev.get(t, []))
    print(f"== {t} ({len(consumers)} consumers)")
    for c in consumers[:8]:
        print(f"   {c}")
    if len(consumers) > 8:
        print(f"   ... +{len(consumers)-8} more")
