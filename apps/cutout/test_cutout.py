import asyncio
from io import BytesIO
import os
from pathlib import Path
import time
import unittest

import numpy as np
from PIL import Image, ImageDraw

import app as cutout_app
from cutout import (
    EmptyCutout,
    InvalidImage,
    MAX_OUTPUT_EDGE,
    MODEL_NAME,
    clean_small_islands,
    decontaminate_edges,
    load_model,
    make_cutout,
)


def encode_jpeg(img: Image.Image) -> bytes:
    buf = BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=92)
    return buf.getvalue()


class FakeSession:
    def __init__(self, mask_fn):
        self.mask_fn = mask_fn

    def predict(self, img: Image.Image, *args, **kwargs):
        return [self.mask_fn(img)]


class PostProcessingTests(unittest.TestCase):
    def test_clean_small_islands_preserves_pair_of_shoes_and_drops_distant_specks(self):
        alpha = np.zeros((400, 500), dtype=np.uint8)
        # Left shoe & right shoe (two separated large components)
        alpha[120:260, 40:200] = 255
        alpha[130:260, 300:440] = 255
        # Distant tiny stray dust speck (4x4 = 16 px) + faint halo around it
        alpha[10:14, 10:14] = 200
        alpha[9:15, 9:15] = np.maximum(alpha[9:15, 9:15], 12)
        # Ultra-faint background noise (< 8)
        alpha[350:360, 200:220] = 5

        cleaned = clean_small_islands(alpha)
        # Both shoes stay completely intact
        self.assertEqual(int(cleaned[190, 120]), 255)
        self.assertEqual(int(cleaned[190, 370]), 255)
        self.assertEqual(int((cleaned[120:260, 40:200] == 255).sum()), 140 * 160)
        self.assertEqual(int((cleaned[130:260, 300:440] == 255).sum()), 130 * 140)
        # Distant tiny speck, its faint halo, and sub-threshold haze are removed
        self.assertEqual(int(cleaned[9:15, 9:15].max()), 0)
        self.assertEqual(int(cleaned[350:360, 200:220].max()), 0)

    def test_clean_small_islands_preserves_thin_strap_and_near_details(self):
        alpha = np.zeros((1024, 1024), dtype=np.uint8)
        # Main garment body
        alpha[300:900, 260:760] = 255
        # 1 px wide, 130 px long thin strap with a 1 px dip to alpha=15 at the attachment point
        alpha[169:299, 360] = 220
        alpha[299, 360] = 15
        # Small 20 px detached lace/fringe detail sitting 3 px away from the garment
        alpha[292:297, 620:624] = 200
        # Distant 25 px floating dust speck in the corner (> 12 px away)
        alpha[20:25, 20:25] = 200

        cleaned = clean_small_islands(alpha)
        # Thin strap and near lace fragment must remain intact
        self.assertEqual(int((cleaned[169:299, 360] == 220).sum()), 130)
        self.assertEqual(int((cleaned[292:297, 620:624] == 200).sum()), 20)
        # Distant corner speck is cleaned
        self.assertEqual(int(cleaned[20:25, 20:25].max()), 0)

    def test_clean_small_islands_preserves_sheer_garment_detail_when_dropping_speck(self):
        alpha = np.zeros((256, 256), dtype=np.uint8)
        # Main opaque garment
        alpha[80:200, 80:180] = 255
        # Delicate sheer detail extending 22 px out from the garment with alpha=12 (44 px total)
        alpha[120:122, 180:202] = 12
        # Unrelated distant corner speck (alpha=200) with its own faint alpha=12 halo
        alpha[10:14, 10:14] = 200
        alpha[9:15, 9:15] = np.maximum(alpha[9:15, 9:15], 12)

        cleaned = clean_small_islands(alpha)
        # All 44 sheer pixels connected to the garment must survive untouched
        self.assertEqual(int((cleaned[120:122, 180:202] == 12).sum()), 44)
        # Distant speck and its faint halo are completely cleared
        self.assertEqual(int(cleaned[9:15, 9:15].max()), 0)

    def test_clean_small_islands_handles_high_noise_1024_mask_quickly(self):
        alpha = np.zeros((1024, 1024), dtype=np.uint8)
        # Central garment
        alpha[300:724, 300:724] = 255
        # ~100k isolated 1 px noise specks scattered across the background
        alpha[0:1024:3, 0:1024:3] = np.maximum(alpha[0:1024:3, 0:1024:3], 200)
        # Clear a 20 px moat around the garment so background specks are > 12 px away
        alpha[280:300, 280:744] = 0
        alpha[724:744, 280:744] = 0
        alpha[280:744, 280:300] = 0
        alpha[280:744, 724:744] = 0

        t0 = time.perf_counter()
        cleaned = clean_small_islands(alpha)
        elapsed = time.perf_counter() - t0

        self.assertLess(elapsed, 1.0)
        self.assertEqual(int(cleaned[500, 500]), 255)
        self.assertEqual(int(cleaned[0:200, 0:200].max()), 0)

    def test_clean_small_islands_removes_distant_watermark_letters_and_preserves_earring_pair(self):
        # 1) Garment with a row of distant watermark letters (300 px each, 30 px below hem)
        alpha = np.zeros((1024, 1024), dtype=np.uint8)
        alpha[160:760, 312:712] = 255  # 240,000 px garment
        for i in range(12):
            x0 = 260 + i * 42
            alpha[790:810, x0 : x0 + 15] = 230  # 300 px letter block
            alpha[789:811, x0 - 1 : x0 + 16] = np.maximum(
                alpha[789:811, x0 - 1 : x0 + 16], 12
            )
        cleaned = clean_small_islands(alpha)
        self.assertEqual(int((cleaned[160:760, 312:712] == 255).sum()), 600 * 400)
        self.assertEqual(int(cleaned[785:820, :].max()), 0)

        # 2) Pair of small earrings (800 px each, 180 px apart) must both survive
        earrings = np.zeros((400, 400), dtype=np.uint8)
        earrings[180:220, 80:100] = 255
        earrings[180:220, 280:300] = 255
        cleaned_earrings = clean_small_islands(earrings)
        self.assertEqual(int((cleaned_earrings[180:220, 80:100] == 255).sum()), 800)
        self.assertEqual(int((cleaned_earrings[180:220, 280:300] == 255).sum()), 800)

        # 3) Large secondary accessory (>= 4096 px cap) stays protected even when far away
        coat_and_accessory = np.zeros((1024, 1024), dtype=np.uint8)
        coat_and_accessory[100:900, 100:600] = 255  # 400,000 px coat
        coat_and_accessory[700:770, 750:820] = 255  # 4,900 px accessory
        cleaned_coat = clean_small_islands(coat_and_accessory)
        self.assertEqual(int((cleaned_coat[700:770, 750:820] == 255).sum()), 4900)

        # 4) Boundary guard: fragment within <= 12 px of the garment (row 359 -> row 371) stays protected
        near_guard = np.zeros((512, 512), dtype=np.uint8)
        near_guard[100:360, 100:360] = 255  # 67,600 px garment (bottom edge at row 359)
        near_guard[371:381, 200:220] = 230  # 200 px block at exact 12 px distance
        cleaned_near = clean_small_islands(near_guard)
        self.assertEqual(int((cleaned_near[371:381, 200:220] == 230).sum()), 200)

    def test_clean_small_islands_never_empties_tiny_masks(self):
        alpha = np.zeros((64, 64), dtype=np.uint8)
        # Two tiny 3x3 (9 px) components at alpha=16
        alpha[10:13, 10:13] = 16
        alpha[40:43, 40:43] = 16

        cleaned = clean_small_islands(alpha)
        self.assertEqual(int((cleaned[10:13, 10:13] == 16).sum()), 9)
        self.assertEqual(int((cleaned[40:43, 40:43] == 16).sum()), 9)

        img = Image.new("RGB", (64, 64), (240, 240, 240))
        webp_bytes = make_cutout(
            encode_jpeg(img),
            FakeSession(lambda _pil: Image.fromarray(alpha, mode="L")),
        )
        with Image.open(BytesIO(webp_bytes)) as out:
            self.assertEqual(out.format, "WEBP")
            self.assertEqual(out.mode, "RGBA")

    def test_decontaminate_edges_keeps_opaque_exact_and_never_bleeds_across_gaps(self):
        rgb = np.full((64, 64, 3), 255, dtype=np.uint8)
        alpha = np.zeros((64, 64), dtype=np.uint8)

        # Dark navy garment interior with exact RGB (28, 36, 52)
        rgb[16:48, 16:36] = (28, 36, 52)
        alpha[16:48, 16:36] = 255

        # Contiguous 1 px semi-transparent fringe polluted with white background
        rgb[15, 16:36] = (200, 205, 210)
        alpha[15, 16:36] = 64

        # Separate red opaque component and a cyan semi-transparent component 3 px across alpha=0 gap
        rgb[16:32, 40:46] = (220, 20, 20)
        alpha[16:32, 40:46] = 255
        # Gap at cols 46, 47, 48 stays alpha=0
        rgb[16:32, 49:55] = (15, 180, 215)
        alpha[16:32, 49:55] = 180

        cleaned = decontaminate_edges(rgb, alpha)
        # Interior opaque pixels must remain bit-for-bit identical (no color/white-balance shift)
        np.testing.assert_array_equal(cleaned[16:48, 16:36], rgb[16:48, 16:36])
        # Contiguous white-polluted edge shifts strongly toward dark navy
        self.assertLess(int(cleaned[15, 24, 0]), 60)
        self.assertLess(int(cleaned[15, 24, 1]), 70)
        self.assertLess(int(cleaned[15, 24, 2]), 85)
        # Cyan component across the 3 px transparent gap must NOT absorb red
        np.testing.assert_array_equal(cleaned[16:32, 49:55], rgb[16:32, 49:55])
        # Transparent background pixels are zeroed out
        np.testing.assert_array_equal(cleaned[0, 0], np.array([0, 0, 0], dtype=np.uint8))

    def test_make_cutout_outputs_640px_rgba_webp_including_tiny_opaque_crop(self):
        # 1024x800 garment image should resize down to 640px longest edge
        img = Image.new("RGB", (1024, 800), (245, 245, 245))
        draw = ImageDraw.Draw(img)
        draw.rectangle([100, 80, 924, 720], fill=(35, 50, 75))

        def fake_mask(pil_img: Image.Image) -> Image.Image:
            m = Image.new("L", pil_img.size, 0)
            ImageDraw.Draw(m).rectangle([100, 80, 924, 720], fill=255)
            return m

        webp_bytes = make_cutout(encode_jpeg(img), FakeSession(fake_mask))
        with Image.open(BytesIO(webp_bytes)) as out:
            self.assertEqual(out.format, "WEBP")
            self.assertEqual(out.mode, "RGBA")
            self.assertEqual(max(out.size), MAX_OUTPUT_EDGE)

        # Tiny 8x8 all-opaque crop must still keep >= 1 px transparent padding and RGBA mode
        tiny = Image.new("RGB", (8, 8), (40, 50, 60))
        tiny_webp = make_cutout(
            encode_jpeg(tiny),
            FakeSession(lambda pil_img: Image.new("L", pil_img.size, 255)),
        )
        with Image.open(BytesIO(tiny_webp)) as out:
            self.assertEqual(out.format, "WEBP")
            self.assertEqual(out.mode, "RGBA")
            self.assertEqual(out.size, (10, 10))
            self.assertEqual(out.getpixel((0, 0))[3], 0)

        # Oversized input (> 1024 px) raises InvalidImage
        too_big = Image.new("RGB", (1200, 600), (255, 255, 255))
        with self.assertRaises(InvalidImage):
            make_cutout(encode_jpeg(too_big), FakeSession(fake_mask))

        # Corrupt bytes raise InvalidImage
        with self.assertRaises(InvalidImage):
            make_cutout(b"not-a-jpeg", FakeSession(fake_mask))

        # Empty mask raises EmptyCutout
        with self.assertRaises(EmptyCutout):
            make_cutout(
                encode_jpeg(img),
                FakeSession(lambda pil_img: Image.new("L", pil_img.size, 0)),
            )


class ModelAndServiceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        models_root = Path(__file__).resolve().parent / ".models"
        os.environ.setdefault("U2NET_HOME", str(models_root))
        os.environ.setdefault("OMP_NUM_THREADS", "2")
        model_file = models_root / "models" / MODEL_NAME / f"{MODEL_NAME}.onnx"
        if not model_file.exists():
            raise unittest.SkipTest(f"Cached model not found at {model_file}")
        cls.session = load_model()

    def test_real_isnet_model_and_asgi_endpoints(self):
        # Synthetic high-contrast garment silhouette (dark coat with sleeve gaps) on light background
        img = Image.new("RGB", (800, 800), (242, 240, 236))
        draw = ImageDraw.Draw(img)
        draw.rectangle([260, 140, 540, 660], fill=(32, 38, 48))
        draw.polygon([(260, 150), (140, 560), (210, 580), (275, 270)], fill=(32, 38, 48))
        draw.polygon([(540, 150), (660, 560), (590, 580), (525, 270)], fill=(32, 38, 48))
        jpeg = encode_jpeg(img)

        webp_bytes = make_cutout(jpeg, self.session)
        self.assertLess(len(webp_bytes), 1024 * 1024)
        with Image.open(BytesIO(webp_bytes)) as out:
            self.assertEqual(out.format, "WEBP")
            self.assertEqual(out.mode, "RGBA")
            self.assertLessEqual(max(out.size), MAX_OUTPUT_EDGE)
            self.assertGreater(max(out.size), 320)

        # Exercise FastAPI ASGI routes (/health and /cutout) end-to-end with loaded session
        async def call_asgi(method: str, path: str, body: bytes = b"", headers=None):
            status_code = None
            response_headers = {}
            chunks = []
            sent = False

            async def receive():
                nonlocal sent
                if not sent:
                    sent = True
                    return {"type": "http.request", "body": body, "more_body": False}
                return {"type": "http.disconnect"}

            async def send(message):
                nonlocal status_code
                if message["type"] == "http.response.start":
                    status_code = message["status"]
                    for k, v in message.get("headers", []):
                        response_headers[k.decode().lower()] = v.decode()
                elif message["type"] == "http.response.body":
                    chunks.append(message.get("body", b""))

            scope = {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "1.1",
                "method": method,
                "scheme": "http",
                "path": path,
                "raw_path": path.encode(),
                "query_string": b"",
                "headers": headers or [],
                "client": ("127.0.0.1", 12345),
                "server": ("127.0.0.1", 7000),
            }
            await cutout_app.app(scope, receive, send)
            return status_code, response_headers, b"".join(chunks)

        async def run_requests():
            cutout_app.app.state.session = self.session
            cutout_app.app.state.processing = asyncio.Lock()
            st_h, _, body_h = await call_asgi("GET", "/health")
            self.assertEqual(st_h, 200)
            self.assertIn(b"ready", body_h)

            st_bad, _, _ = await call_asgi(
                "POST", "/cutout", body=jpeg, headers=[(b"content-type", b"image/png")]
            )
            self.assertEqual(st_bad, 415)

            st_ok, hdrs, body_ok = await call_asgi(
                "POST", "/cutout", body=jpeg, headers=[(b"content-type", b"image/jpeg")]
            )
            self.assertEqual(st_ok, 200)
            self.assertEqual(hdrs.get("content-type"), "image/webp")
            self.assertTrue(body_ok.startswith(b"RIFF"))
            self.assertEqual(body_ok[8:12], b"WEBP")

        asyncio.run(run_requests())


if __name__ == "__main__":
    unittest.main()
