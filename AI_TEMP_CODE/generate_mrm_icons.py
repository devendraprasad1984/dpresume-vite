#!/usr/bin/env python3
"""Generates clean Multi-Repo Merge PNG, ICO, and iconset PNGs using only Python stdlib."""
import math
import os
import struct
import zlib

OUT_DIR = "/Users/devendra/workspace/code/dpresume-vite/extensions/mrm_desktop/src-tauri/icons"


def write_png(path: str, width: int, height: int, rgba: bytes) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba[y * stride : (y + 1) * stride])

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(data)


def dist_seg(px: float, py: float, x1: float, y1: float, x2: float, y2: float) -> float:
    dx, dy = x2 - x1, y2 - y1
    l2 = dx * dx + dy * dy
    t = 0.0 if l2 == 0 else max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / l2))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def render_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    r_outer = size * 0.22
    pad = size * 0.06
    half = size / 2.0

    # Git merge glyph coordinates in normalized [0, 1] space
    n1 = (0.33, 0.26)
    n2 = (0.33, 0.74)
    n3 = (0.68, 0.50)
    node_r = size * 0.075
    stroke_r = size * 0.036

    for y in range(size):
        for x in range(size):
            px, py = x + 0.5, y + 0.5
            # Rounded rectangle SDF
            qx = abs(px - half) - (half - pad - r_outer)
            qy = abs(py - half) - (half - pad - r_outer)
            sdf = math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - r_outer
            alpha = max(0.0, min(1.0, 0.5 - sdf))
            if alpha <= 0.0:
                continue

            # Subtle dark-blue slate gradient background
            t = py / size
            bg_r = 26 + 10 * t
            bg_g = 33 + 12 * t
            bg_b = 48 + 18 * t

            # Subtle border
            border_mix = max(0.0, min(1.0, 1.0 - abs(sdf + 1.5) / 2.0)) * 0.35
            cr = bg_r * (1 - border_mix) + 92 * border_mix
            cg = bg_g * (1 - border_mix) + 156 * border_mix
            cb = bg_b * (1 - border_mix) + 245 * border_mix

            # Lines (vertical trunk + merge curve)
            d_line1 = dist_seg(px, py, n1[0] * size, n1[1] * size, n2[0] * size, n2[1] * size)
            d_line2 = dist_seg(px, py, n1[0] * size, n1[1] * size, n3[0] * size, n3[1] * size)
            d_line3 = dist_seg(px, py, n2[0] * size, n2[1] * size, n3[0] * size, n3[1] * size)
            d_lines = min(d_line1, d_line2, d_line3)
            line_cov = max(0.0, min(1.0, stroke_r + 0.7 - d_lines))

            # Nodes
            d_n1 = math.hypot(px - n1[0] * size, py - n1[1] * size)
            d_n2 = math.hypot(px - n2[0] * size, py - n2[1] * size)
            d_n3 = math.hypot(px - n3[0] * size, py - n3[1] * size)
            c1 = max(0.0, min(1.0, node_r + 0.7 - d_n1))
            c2 = max(0.0, min(1.0, node_r + 0.7 - d_n2))
            c3 = max(0.0, min(1.0, node_r + 0.7 - d_n3))

            # Blend line (#8fb8ff), left nodes (#5c9cf5), merged target node (#73c991)
            if line_cov > 0:
                cr = cr * (1 - line_cov) + 150 * line_cov
                cg = cg * (1 - line_cov) + 190 * line_cov
                cb = cb * (1 - line_cov) + 250 * line_cov
            for cov, rgb in ((c1, (92, 156, 245)), (c2, (92, 156, 245)), (c3, (115, 201, 145))):
                if cov > 0:
                    cr = cr * (1 - cov) + rgb[0] * cov
                    cg = cg * (1 - cov) + rgb[1] * cov
                    cb = cb * (1 - cov) + rgb[2] * cov

            idx = (y * size + x) * 4
            buf[idx] = int(max(0, min(255, round(cr))))
            buf[idx + 1] = int(max(0, min(255, round(cg))))
            buf[idx + 2] = int(max(0, min(255, round(cb))))
            buf[idx + 3] = int(max(0, min(255, round(alpha * 255))))
    return bytes(buf)


def write_ico(path: str, png_path_256: str) -> None:
    with open(png_path_256, "rb") as f:
        png_data = f.read()
    header = struct.pack("<HHH", 0, 1, 1)
    entry = struct.pack("<BBBBHHII", 0, 0, 0, 0, 1, 32, len(png_data), 22)
    with open(path, "wb") as f:
        f.write(header + entry + png_data)


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    iconset = os.path.join(OUT_DIR, "icon.iconset")
    os.makedirs(iconset, exist_ok=True)

    for sz, name in [
        (32, "32x32.png"),
        (128, "128x128.png"),
        (256, "128x128@2x.png"),
        (512, "icon.png"),
    ]:
        write_png(os.path.join(OUT_DIR, name), sz, sz, render_icon(sz))

    for sz in [16, 32, 128, 256, 512]:
        data = render_icon(sz)
        write_png(os.path.join(iconset, f"icon_{sz}x{sz}.png"), sz, sz, data)
        if sz <= 256:
            data2x = render_icon(sz * 2)
            write_png(os.path.join(iconset, f"icon_{sz}x{sz}@2x.png"), sz * 2, sz * 2, data2x)

    write_ico(os.path.join(OUT_DIR, "icon.ico"), os.path.join(OUT_DIR, "128x128@2x.png"))


if __name__ == "__main__":
    main()
