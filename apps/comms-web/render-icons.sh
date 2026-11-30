#!/usr/bin/env sh
# Renders every pixel icon of the web app from its scalable drawing (spec 039), so the two never
# differ. Run it after editing public/icon.svg or public/icon-maskable.svg. Needs resvg
# (`brew install resvg`).
set -eu
cd "$(dirname "$0")/public"
resvg --width 192 --height 192 icon.svg icon-192.png
resvg --width 512 --height 512 icon.svg icon-512.png
resvg --width 180 --height 180 icon.svg apple-touch-icon.png
resvg --width 512 --height 512 icon-maskable.svg icon-maskable-512.png
