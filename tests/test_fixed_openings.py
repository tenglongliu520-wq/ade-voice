from pathlib import Path
import tempfile
import unittest
import sys
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'src'))
from fixed_openings import load_openings, PHRASES


class FixedOpenings(unittest.TestCase):
    def test_short_mandarin_limit(self):
        from serve_selected_voice import short_stream_limit
        self.assertEqual(short_stream_limit('在与朋友相处时，'), 72)
        self.assertEqual(short_stream_limit('明天12:00开会。'), 2048)
        self.assertEqual(short_stream_limit('请检查PDF文件。'), 2048)
        self.assertEqual(short_stream_limit('这是一段比较长的完整回答，需要慢慢读完。'), 2048)

    def test_roundtrip_reference_and_corruption(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            self.assertEqual(load_openings(root, {}), {})
            self.assertFalse((root/'cache').exists())
            clips = load_openings(root, {}, lambda _: [np.full(12000, .25)])
            self.assertEqual(set(clips), set(PHRASES))
            self.assertEqual(load_openings(root, {}), clips)
            self.assertEqual(load_openings(root, {'reference':'other'}), {})
            path = next((root/'cache'/'fixed-openings').glob('*.pcm'))
            path.write_bytes(path.read_bytes()[:-2]+bytes(2))
            self.assertEqual(len(load_openings(root, {})), len(clips)-1)

    def test_silence_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                load_openings(Path(tmp), {}, lambda _: [np.zeros(12000)])


if __name__ == '__main__':
    unittest.main()
