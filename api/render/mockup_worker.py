"""
Bộ dựng mockup (chạy thường trực, Node gọi qua stdin/stdout, mỗi dòng một JSON).

Ảnh vào là file RGBA thô do Node (sharp) chuẩn hoá sẵn: đã xoay theo EXIF, đã về sRGB,
thiết kế đã cắt/đệm theo tỉ lệ vùng và thu về đúng cỡ cần dùng. Ở đây chỉ làm hình học và ghép lớp:

  1. Mỗi vùng (slot): phép chiếu phối cảnh từ hình vuông đơn vị (u, v) sang 4 góc trên ảnh nền,
     cộng thêm độ lệch uốn cong nội suy Catmull-Rom trên lưới điểm điều khiển (nếu có).
     Ánh xạ ngược điểm ảnh → (u, v) bằng lặp điểm bất động, rồi cv2.remap lấy màu thiết kế.
  2. Đổ bóng: nhân màu thiết kế với độ sáng ảnh nền (chia cho điểm trắng), theo cường độ.
  3. Mặt nạ (vùng được phép hiện thiết kế) và lớp phủ (lò xo, kẹp, bóng loá) đặt trên cùng.

Quy ước toạ độ giống trình xem WebGL trên web: toạ độ liên tục, tâm điểm ảnh (i, j) ở (i + 0.5, j + 0.5).
"""

import json
import sys
import time
import traceback

import cv2
import numpy as np

# Lưới nội suy độ uốn: tính đúng công thức trên lưới này rồi nội suy tuyến tính (sai khác < 0,1 px).
FIELD = 128
ITERATIONS = 6
_cache: dict[str, np.ndarray] = {}
_bbox_cache: dict[str, tuple[int, int, int, int] | None] = {}


def load(spec: dict, channels: int) -> np.ndarray:
    key = spec["path"]
    arr = _cache.get(key)
    if arr is None:
        arr = np.fromfile(key, dtype=np.uint8).reshape(spec["h"], spec["w"], channels)
        if spec.get("cache"):
            if len(_cache) >= 12:
                _cache.pop(next(iter(_cache)))
            _cache[key] = arr
    return arr


def homography(corners) -> np.ndarray:
    src = np.float32([[0, 0], [1, 0], [1, 1], [0, 1]])
    return cv2.getPerspectiveTransform(src, np.float32(corners)).astype(np.float64)


def apply_h(h: np.ndarray, x: np.ndarray, y: np.ndarray):
    w = h[2, 0] * x + h[2, 1] * y + h[2, 2]
    w = np.where(np.abs(w) < 1e-12, 1e-12, w)
    return (h[0, 0] * x + h[0, 1] * y + h[0, 2]) / w, (h[1, 0] * x + h[1, 1] * y + h[1, 2]) / w, w


def cr_weights(t: np.ndarray, n: int):
    """Catmull-Rom trên các nút 0..n (biên lặp lại nút cuối). Trả chỉ số (k, 4) và trọng số (k, 4)."""
    x = np.clip(t, 0.0, 1.0) * n
    i = np.clip(np.floor(x), 0, n - 1).astype(np.int64)
    s = x - i
    s2, s3 = s * s, s * s * s
    w = np.stack([0.5 * (-s + 2 * s2 - s3), 0.5 * (2 - 5 * s2 + 3 * s3), 0.5 * (s + 4 * s2 - 3 * s3), 0.5 * (-s2 + s3)], axis=1)
    idx = np.clip(np.stack([i - 1, i, i + 1, i + 2], axis=1), 0, n)
    return idx, w


def displacement_field(grid) -> np.ndarray | None:
    """Độ lệch (dx, dy) trên lưới (FIELD+1)² của (u, v). None nếu không uốn."""
    if not grid:
        return None
    cols, rows = int(grid["cols"]), int(grid["rows"])
    off = np.asarray(grid["offsets"], dtype=np.float64).reshape(rows + 1, cols + 1, 2)
    # Bốn góc là góc phối cảnh, không lệch.
    off[0, 0] = off[0, cols] = off[rows, 0] = off[rows, cols] = 0
    if not np.any(off):
        return None
    t = np.linspace(0.0, 1.0, FIELD + 1)
    iu, wu = cr_weights(t, cols)
    iv, wv = cr_weights(t, rows)
    # Nội suy theo u trên từng hàng nút, rồi theo v.
    rows_u = np.zeros((rows + 1, FIELD + 1, 2))
    for c in range(4):
        rows_u += off[:, iu[:, c], :] * wu[None, :, c, None]
    field = np.zeros((FIELD + 1, FIELD + 1, 2))
    for c in range(4):
        field += rows_u[iv[:, c], :, :] * wv[:, c, None, None]
    return field.astype(np.float32)  # [v, u, (dx, dy)]


def forward(h: np.ndarray, field, u: np.ndarray, v: np.ndarray):
    x, y, _ = apply_h(h, u, v)
    if field is not None:
        d = sample_field(field, u, v)
        x, y = x + d[..., 0], y + d[..., 1]
    return x, y


def sample_field(field: np.ndarray, u: np.ndarray, v: np.ndarray) -> np.ndarray:
    mx = (np.clip(u, 0, 1) * FIELD).astype(np.float32)
    my = (np.clip(v, 0, 1) * FIELD).astype(np.float32)
    if mx.ndim == 1:
        return cv2.remap(field, mx[None, :], my[None, :], cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)[0]
    return cv2.remap(field, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def slot_bbox(h, field, width, height):
    t = np.linspace(0, 1, 129)
    zeros, ones = np.zeros_like(t), np.ones_like(t)
    us = np.concatenate([t, ones, t[::-1], zeros])
    vs = np.concatenate([zeros, t, ones, t[::-1]])
    x, y = forward(h, field, us, vs)
    x0, y0 = max(0, int(np.floor(x.min())) - 2), max(0, int(np.floor(y.min())) - 2)
    x1, y1 = min(width, int(np.ceil(x.max())) + 2), min(height, int(np.ceil(y.max())) + 2)
    return (x0, y0, x1, y1) if x1 > x0 and y1 > y0 else None


def auto_white(base: np.ndarray, corners) -> float:
    """Điểm trắng tự động: phân vị 95 độ sáng nền trong tứ giác (giống trình xem trên web)."""
    hgt, wid = base.shape[:2]
    scale = min(1.0, 512.0 / max(hgt, wid))
    small = cv2.resize(base[..., :3], (max(1, round(wid * scale)), max(1, round(hgt * scale))), interpolation=cv2.INTER_AREA) if scale < 1 else base[..., :3]
    poly = np.round(np.float32(corners) * scale).astype(np.int32)
    mask = np.zeros(small.shape[:2], np.uint8)
    cv2.fillPoly(mask, [poly], 255)
    px = small[mask > 0].astype(np.float32)
    if len(px) < 16:
        return 1.0
    luma = (0.2126 * px[:, 0] + 0.7152 * px[:, 1] + 0.0722 * px[:, 2]) / 255.0
    return float(max(0.05, np.percentile(luma, 95)))


def render_slot(out: np.ndarray, base: np.ndarray, mask, slot: dict, design: np.ndarray):
    hgt, wid = out.shape[:2]
    h = homography(slot["corners"])
    field = displacement_field(slot.get("grid"))
    box = slot_bbox(h, field, wid, hgt)
    if box is None:
        return
    x0, y0, x1, y1 = box
    px, py = np.meshgrid(np.arange(x0, x1, dtype=np.float64) + 0.5, np.arange(y0, y1, dtype=np.float64) + 0.5)
    hi = np.linalg.inv(h)
    u, v, w = apply_h(hi, px, py)
    if field is not None:
        for _ in range(ITERATIONS):
            d = sample_field(field, u, v).astype(np.float64)
            u, v, w = apply_h(hi, px - d[..., 0], py - d[..., 1])
    th, tw = design.shape[:2]
    mx = (u * tw - 0.5).astype(np.float32)
    my = (v * th - 0.5).astype(np.float32)
    # Điểm nằm sau đường chân trời của phép chiếu: bỏ.
    behind = (w * np.sign(np.linalg.det(hi))) <= 0
    mx[behind] = -10
    my[behind] = -10
    warped = cv2.remap(design, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0)).astype(np.float32)
    alpha = warped[..., 3:4] / 255.0
    if mask is not None:
        alpha = alpha * (mask[y0:y1, x0:x1].astype(np.float32)[..., None] / 255.0)
    region = out[y0:y1, x0:x1, :3].astype(np.float32)
    color = warped[..., :3]
    strength = float(slot.get("shading", 0))
    if strength > 0:
        white = slot.get("whitePoint")
        white = auto_white(base, slot["corners"]) if white is None else max(0.05, float(white))
        src = base[y0:y1, x0:x1, :3].astype(np.float32)
        luma = (0.2126 * src[..., 0] + 0.7152 * src[..., 1] + 0.0722 * src[..., 2]) / 255.0
        shade = 1.0 - strength * (1.0 - np.clip(luma / white, 0.0, 1.0))
        color = color * shade[..., None]
    out[y0:y1, x0:x1, :3] = np.clip(region * (1 - alpha) + color * alpha + 0.5, 0, 255).astype(np.uint8)


def overlay_box(spec, ov: np.ndarray):
    key = spec["path"]
    if key not in _bbox_cache:
        ys, xs = np.nonzero(ov[..., 3])
        _bbox_cache[key] = None if len(xs) == 0 else (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
    return _bbox_cache[key]


def render(job: dict) -> dict:
    base = load(job["base"], 4)
    out = base[..., :3].copy()
    mask = load(job["mask"], 1)[..., 0] if job.get("mask") else None
    for slot, dspec in zip(job["slots"], job["designs"]):
        if dspec is None:
            continue
        render_slot(out, base, mask, slot, load(dspec, 4))
    if job.get("overlay"):
        ov = load(job["overlay"], 4)
        box = overlay_box(job["overlay"], ov)
        if box:
            x0, y0, x1, y1 = box
            a = ov[y0:y1, x0:x1, 3:4].astype(np.float32) / 255.0
            reg = out[y0:y1, x0:x1].astype(np.float32)
            out[y0:y1, x0:x1] = np.clip(reg * (1 - a) + ov[y0:y1, x0:x1, :3].astype(np.float32) * a + 0.5, 0, 255).astype(np.uint8)
    o = job["out"]
    width = o.get("width")
    if width and width < out.shape[1]:
        height = max(1, round(out.shape[0] * width / out.shape[1]))
        out = cv2.resize(out, (int(width), int(height)), interpolation=cv2.INTER_AREA)
    bgr = cv2.cvtColor(out, cv2.COLOR_RGB2BGR)
    fmt = o.get("format", "jpg")
    q = int(o.get("quality", 90))
    if fmt == "png":
        ok, buf = cv2.imencode(".png", bgr, [cv2.IMWRITE_PNG_COMPRESSION, 6])
    elif fmt == "webp":
        ok, buf = cv2.imencode(".webp", bgr, [cv2.IMWRITE_WEBP_QUALITY, q])
    else:
        ok, buf = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, q, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
    if not ok:
        raise RuntimeError("Không mã hoá được ảnh kết quả")
    buf.tofile(o["path"])
    return {"width": int(out.shape[1]), "height": int(out.shape[0])}


def main():
    sys.stdout.write(json.dumps({"ready": True, "opencv": cv2.__version__}) + "\n")
    sys.stdout.flush()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        job = json.loads(line)
        started = time.perf_counter()
        try:
            res = render(job)
            res.update({"id": job["id"], "ok": True, "ms": round((time.perf_counter() - started) * 1000)})
        except Exception as exc:  # noqa: BLE001 - trả lỗi về Node, không chết tiến trình
            traceback.print_exc(file=sys.stderr)
            res = {"id": job.get("id"), "ok": False, "error": str(exc)}
        sys.stdout.write(json.dumps(res) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
