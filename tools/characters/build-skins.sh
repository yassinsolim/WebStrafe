#!/bin/sh
# builds the operators: public/characters/skins/<id>.glb plus its atlas
# (<id>_color, _normal, _data, _mask .webp). the sources are Microsoft Rocketbox
# avatars (MIT) downloaded outside the repo by fetch-rocketbox.sh, see
# docs/assets/characters.md.
#   sh tools/characters/build-skins.sh [ids]    (default: every skin)
set -e
cd "$(dirname "$0")/../.."
OUT=.blender-tmp/characters/skins
DEST=public/characters/skins
mkdir -p "$OUT" "$DEST"
BLENDER=${BLENDER:-blender}
PYTHON=${PYTHON:-python3}
IDS=${1:-warden,drifter}
if ! "$BLENDER" -b --factory-startup --python-exit-code 1 -P tools/blender/characters/build_skins.py -- \
  --skins "$IDS" ${RENDERS:+--renders "$RENDERS"} > "$OUT/log.txt" 2>&1; then
  tail -30 "$OUT/log.txt"
  echo "blender build failed, see $OUT/log.txt"
  exit 1
fi
grep -h "\[characters" "$OUT/log.txt" || true
for id in $(echo "$IDS" | tr ',' ' '); do
  "$PYTHON" tools/characters/skin_textures.py "$id"
  npx tsx tools/characters/optimize-armor.ts "$DEST/$id.glb" "$OUT/${id}_raw.glb"
done
ls -la "$DEST"
