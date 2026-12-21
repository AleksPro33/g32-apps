#!/bin/sh
set -eu
report=$(python3 - "$1" <<'PY'
import sys
from PIL import Image, ImageOps
import zxingcpp
with Image.open(sys.argv[1]) as image:
    values = [code.text for code in zxingcpp.read_barcodes(ImageOps.exif_transpose(image))
              if code.text.startswith(("G32/060/","G32/070/","G32/080/","G32/081/","G32/082/","G32/090/"))]
if len(values) != 1:
    sys.exit("На фото нужен один читаемый QR-отчёт Комфорт G32 0.6.0–0.11.1.")
print(values[0])
PY
)
exec node "$(dirname "$0")/read-report.js" "$report"
