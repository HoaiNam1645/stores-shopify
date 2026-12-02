#!/usr/bin/env sh
# Cài bộ dựng mockup: môi trường Python riêng trong api/render/.venv (không đụng Python hệ thống).
set -eu
cd "$(dirname "$0")"
PY="${PYTHON:-python3}"
if [ ! -x .venv/bin/python ]; then "$PY" -m venv .venv; fi
.venv/bin/python -m pip install --disable-pip-version-check -q --upgrade pip
.venv/bin/python -m pip install --disable-pip-version-check -q -r requirements.txt
.venv/bin/python -I -c "import cv2, numpy; print('OpenCV', cv2.__version__, '· numpy', numpy.__version__)"
