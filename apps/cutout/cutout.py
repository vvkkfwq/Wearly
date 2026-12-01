import ctypes
from io import BytesIO
import os
import sys

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps
from rembg import new_session, remove
from rembg.sessions.base import BaseSession
from scipy.ndimage import binary_dilation, distance_transform_edt, label

MODEL_NAME = "isnet-general-use"
MAX_INPUT_EDGE = 1024
MAX_OUTPUT_EDGE = 640
ALPHA_NOISE_THRESHOLD = 8
ALPHA_BOUNDS_THRESHOLD = 16
OPAQUE_ALPHA_THRESHOLD = 240
DECONTAMINATE_RADIUS_PX = 6
MAX_ISOLATED_ISLAND_AREA_PX = 4096
ISOLATED_ISLAND_MAX_RATIO = 0.015
ISOLATED_SPECK_DISTANCE_PX = 12.0
PADDING_RATIO = 0.05
WEBP_QUALITY = 92
WEBP_METHOD = 4


class InvalidImage(ValueError):
    pass


class EmptyCutout(ValueError):
    pass


def _cpu_thread_count() -> int:
    raw = os.getenv("OMP_NUM_THREADS", "2")
    try:
        return max(1, int(raw))
    except ValueError:
        return 2


def _trim_process_memory() -> None:
    """Ask Linux glibc to return freed inference arenas to the OS between requests."""
    if sys.platform != "linux":
        return
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except OSError:
        pass


def load_model() -> BaseSession:
    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = _cpu_thread_count()
    sess_opts.inter_op_num_threads = 1
    # Disable ORT's persistent CPU arena and mem pattern so large 1024x1024 activations
    # can be released cleanly between serial requests on memory-constrained hosts.
    sess_opts.enable_cpu_mem_arena = False
    sess_opts.enable_mem_pattern = False
    return new_session(
        MODEL_NAME,
        sess_opts=sess_opts,
        providers=["CPUExecutionProvider"],
    )


def clean_small_islands(alpha_u8: np.ndarray) -> np.ndarray:
    """Drop spatially isolated specks and small detached watermark fragments based on
    mask pixel area (< min(4096 px, 1.5% of largest component)), Euclidean distance
    (> 12 px from retained components), and soft-alpha (>= 8) connectivity, while
    preserving thin straps, small subjects, and multi-part items such as pairs of shoes."""
    cleaned = alpha_u8.copy()
    cleaned[cleaned < ALPHA_NOISE_THRESHOLD] = 0

    fg = cleaned >= ALPHA_BOUNDS_THRESHOLD
    if not np.any(fg):
        return cleaned

    structure = np.ones((3, 3), dtype=np.int8)
    labeled, num_features = label(fg, structure=structure)
    if num_features <= 1:
        return cleaned

    counts = np.bincount(labeled.ravel())
    counts[0] = 0
    largest_label = int(np.argmax(counts))
    largest_area = int(counts[largest_label])

    # Never drop the largest component (prevents emptying tiny masks), and only drop
    # spatially isolated islands that are small relative to the main garment (e.g. specks
    # and detached store watermark letters) while preserving pairs of shoes/earrings.
    speck_threshold = min(
        MAX_ISOLATED_ISLAND_AREA_PX, int(largest_area * ISOLATED_ISLAND_MAX_RATIO)
    )
    if speck_threshold <= 0:
        return cleaned

    keep = counts >= speck_threshold
    keep[0] = False
    keep[largest_label] = True

    if np.all(keep[1:]):
        return cleaned

    # Keep any small component that sits close to a retained garment component (e.g. a thin
    # strap or lace detail with a 1 px low-alpha dip), or connects via soft alpha >= 8.
    # Vectorized across the whole frame so noisy masks with tens of thousands of specks stay O(H*W).
    kept_fg = keep[labeled]
    near_kept = distance_transform_edt(~kept_fg) <= ISOLATED_SPECK_DISTANCE_PX
    keep[labeled[near_kept]] = True
    keep[0] = False

    soft_labeled, soft_num = label(
        cleaned >= ALPHA_NOISE_THRESHOLD, structure=structure
    )
    soft_is_kept = np.zeros(soft_num + 1, dtype=bool)
    soft_is_kept[soft_labeled[kept_fg]] = True
    soft_is_kept[0] = False
    keep[labeled[soft_is_kept[soft_labeled]]] = True
    keep[0] = False

    final_kept_fg = keep[labeled]
    drop_fg = (labeled > 0) & (~final_kept_fg)
    if np.any(drop_fg):
        # Only clear faint (8..15) halo pixels that belong to dropped specks and are not
        # soft-connected to any retained garment component, preserving sheer garment details.
        final_soft_kept = np.zeros(soft_num + 1, dtype=bool)
        final_soft_kept[soft_labeled[final_kept_fg]] = True
        final_soft_kept[0] = False

        drop_soft = np.zeros(soft_num + 1, dtype=bool)
        drop_soft[soft_labeled[drop_fg]] = True
        drop_soft[0] = False

        drop_halo = drop_soft[soft_labeled] & (~final_soft_kept[soft_labeled])
        cleaned[drop_fg | drop_halo] = 0

    return cleaned


def _neighbor_sum_3x3(arr: np.ndarray) -> np.ndarray:
    padded = np.pad(arr, ((1, 1), (1, 1)), mode="constant", constant_values=0)
    return (
        padded[:-2, :-2]
        + padded[:-2, 1:-1]
        + padded[:-2, 2:]
        + padded[1:-1, :-2]
        + padded[1:-1, 1:-1]
        + padded[1:-1, 2:]
        + padded[2:, :-2]
        + padded[2:, 1:-1]
        + padded[2:, 2:]
    )


def decontaminate_edges(rgb_u8: np.ndarray, alpha_u8: np.ndarray) -> np.ndarray:
    """Remove background color spill on semi-transparent edge pixels strictly within
    connected foreground regions, without crossing transparent gaps or altering opaque RGB.
    """
    out = rgb_u8.copy()
    opaque = alpha_u8 >= OPAQUE_ALPHA_THRESHOLD
    if not np.any(opaque):
        out[alpha_u8 == 0] = 0
        return out

    fg_mask = alpha_u8 > 0
    known = opaque.copy()
    prop_rgb = np.zeros(rgb_u8.shape, dtype=np.float32)
    prop_rgb[known] = rgb_u8[known].astype(np.float32)

    structure = np.ones((3, 3), dtype=bool)
    for _ in range(DECONTAMINATE_RADIUS_PX):
        frontier = binary_dilation(known, structure=structure) & fg_mask & (~known)
        if not np.any(frontier):
            break
        neighbor_count = _neighbor_sum_3x3(known.astype(np.float32))
        denom = np.maximum(neighbor_count[frontier], 1.0)
        for ch in range(3):
            channel_sum = _neighbor_sum_3x3(prop_rgb[:, :, ch])
            prop_rgb[frontier, ch] = channel_sum[frontier] / denom
        known[frontier] = True

    edge_band = fg_mask & (~opaque) & known
    if np.any(edge_band):
        weight = (
            alpha_u8[edge_band].astype(np.float32) / float(OPAQUE_ALPHA_THRESHOLD)
        ) ** 2
        weight = weight[:, None]
        blended = (
            weight * rgb_u8[edge_band].astype(np.float32)
            + (1.0 - weight) * prop_rgb[edge_band]
        )
        out[edge_band] = np.clip(np.round(blended), 0, 255).astype(np.uint8)

    out[alpha_u8 == 0] = 0
    return out


def compose_cutout(image: Image.Image, mask: Image.Image) -> Image.Image:
    rgb = np.asarray(image.convert("RGB"), dtype=np.uint8)
    alpha = clean_small_islands(np.asarray(mask.convert("L"), dtype=np.uint8))
    rgb_clean = decontaminate_edges(rgb, alpha)
    return Image.fromarray(np.dstack([rgb_clean, alpha]), mode="RGBA")


def make_cutout(jpeg: bytes, session: BaseSession) -> bytes:
    try:
        with Image.open(BytesIO(jpeg), formats=["JPEG"]) as source:
            if max(source.size) > MAX_INPUT_EDGE:
                raise InvalidImage(
                    "The JPEG must be at most 1024 px on its longest edge."
                )
            image = ImageOps.exif_transpose(source).convert("RGB")
    except (OSError, Image.DecompressionBombError) as error:
        raise InvalidImage("The request body must contain a valid JPEG.") from error

    try:
        mask = remove(image, session=session, only_mask=True)
        cutout = compose_cutout(image, mask)
        alpha = cutout.getchannel("A")
        # Ignore faint pixels when finding the bounds, but keep the soft alpha inside the crop.
        bounds = alpha.point(
            lambda value: 255 if value >= ALPHA_BOUNDS_THRESHOLD else 0
        ).getbbox()
        if bounds is None:
            raise EmptyCutout("No foreground was found.")

        cropped = cutout.crop(bounds)
        # Keep at least 1 px of transparent margin so small opaque crops still encode as RGBA WebP.
        padding = max(1, round(max(cropped.size) * PADDING_RATIO))
        padded = ImageOps.expand(cropped, border=padding, fill=(0, 0, 0, 0))
        # Preserve detail up to 640 px on the longest edge without enlarging smaller sources.
        padded.thumbnail((MAX_OUTPUT_EDGE, MAX_OUTPUT_EDGE), Image.Resampling.LANCZOS)
        output = BytesIO()
        padded.save(
            output,
            format="WEBP",
            lossless=False,
            quality=WEBP_QUALITY,
            method=WEBP_METHOD,
        )
        return output.getvalue()
    finally:
        _trim_process_memory()
