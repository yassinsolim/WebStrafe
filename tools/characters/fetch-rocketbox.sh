#!/bin/sh
# downloads the Microsoft Rocketbox avatars the operators are dressed from
# (MIT, Copyright (c) 2020 Microsoft) into $WEBSTRAFE_ASSETS/rocketbox/<avatar>/.
#   sh tools/characters/fetch-rocketbox.sh
set -e
DEST="${WEBSTRAFE_ASSETS:-$HOME/Assets/webstrafe}/rocketbox"
RAW=https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/master
LIST=https://api.github.com/repos/microsoft/Microsoft-Rocketbox/contents
mkdir -p "$DEST"
curl -fsSL "$RAW/LICENSE.md" -o "$DEST/LICENSE.md"
for avatar in Military_Male_04 Police_Male_02; do
  base="Assets/Avatars/Professions/$avatar"
  mkdir -p "$DEST/$avatar"
  curl -fsSL "$RAW/$base/Export/$avatar.fbx" -o "$DEST/$avatar/$avatar.fbx"
  for file in $(curl -fsSL "$LIST/$base/Textures" | grep -o '"name": *"[^"]*\.tga"' | cut -d'"' -f4); do
    curl -fsSL "$RAW/$base/Textures/$file" -o "$DEST/$avatar/$file"
  done
done
ls "$DEST"
