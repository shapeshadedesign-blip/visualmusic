#!/bin/bash
# Stream mbdump.tar.bz2 (MusicBrainz core dump, CC0), extract only the listed members into
# an empty data/mbdump/, and check the SHA-256 of the streamed bytes against SHA256SUMS.
# The archive is never written to disk. Usage: stream_dump.sh <dump folder name>
set -u -o pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DUMP="${1:?dump folder name, e.g. 20261210-162346}"
BASE="https://data.metabrainz.org/pub/musicbrainz/data/fullexport/$DUMP"
DEST="$ROOT/data/mbdump"
LOGDIR="$ROOT/data/logs"
UA="music-visual-spike/0.1"
# Exact member names only; bsdtar refuses absolute paths and '..' by default.
MEMBERS=(
  mbdump/genre mbdump/l_genre_genre mbdump/link mbdump/link_type
  mbdump/artist mbdump/artist_credit_name
  mbdump/release_group mbdump/release_group_primary_type
  mbdump/release mbdump/release_country mbdump/release_unknown_country
  mbdump/url mbdump/l_release_url mbdump/l_release_group_url
  SCHEMA_SEQUENCE
)

mkdir -p "$LOGDIR"
curl -fsS -A "$UA" "$BASE/SHA256SUMS" > "$LOGDIR/SHA256SUMS" || { echo "no SHA256SUMS"; exit 2; }
WANT="$(grep -E ' \*?mbdump\.tar\.bz2$' "$LOGDIR/SHA256SUMS" | cut -d' ' -f1)"
[ -n "$WANT" ] || { echo "mbdump.tar.bz2 not in SHA256SUMS"; exit 2; }

for attempt in 1 2; do
  rm -rf "$DEST"; mkdir -p "$DEST"
  rm -f "$LOGDIR/sha.txt"
  start=$(date +%s)
  echo "attempt $attempt start $(date -u +%FT%TZ) want $WANT"
  curl -fL -# -A "$UA" "$BASE/mbdump.tar.bz2" 2> "$LOGDIR/curl.log" \
    | tee >(shasum -a 256 | cut -d' ' -f1 > "$LOGDIR/sha.txt") \
    | bzip2 -dc \
    | { tar -x -v -f - -C "$DEST" "${MEMBERS[@]}" 2> "$LOGDIR/tar.log"; rc=$?; cat > /dev/null; exit $rc; }
  codes=("${PIPESTATUS[@]}")
  for _ in $(seq 1 60); do [ -s "$LOGDIR/sha.txt" ] && break; sleep 1; done
  got="$(cat "$LOGDIR/sha.txt" 2>/dev/null)"
  secs=$(( $(date +%s) - start ))
  echo "attempt $attempt end $(date -u +%FT%TZ) seconds $secs exit codes ${codes[*]} got $got"
  if [ "${codes[0]}" = 0 ] && [ "${codes[2]}" = 0 ] && [ "${codes[3]}" = 0 ] && [ "$got" = "$WANT" ]; then
    echo "RESULT ok sha256 match seconds $secs"
    echo "$secs" > "$LOGDIR/seconds.txt"; echo "$got" > "$LOGDIR/sha_match.txt"
    exit 0
  fi
  echo "attempt $attempt failed; tar log tail:"; tail -5 "$LOGDIR/tar.log"
done
echo "RESULT failed twice"
exit 1
