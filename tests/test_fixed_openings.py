from pathlib import Path
import tempfile
import unittest
import sys
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'src'))
from fixed_openings import load_openings, PHRASES


class FixedOpenings(unittest.TestCase):
    def test_host_additions_are_separate_from_browser_assets(self):
        from fixed_openings import HOST_ONLY
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            render = lambda _: [np.full(12000, .25)]
            browser = load_openings(root, {}, render)
            host = load_openings(root, {}, render, host_only=True)
            self.assertEqual(len(browser), 7)
            self.assertEqual(set(host), set(HOST_ONLY))
            self.assertTrue(set(host).isdisjoint(browser))
            self.assertEqual(load_openings(root, {}), browser)
            self.assertEqual(load_openings(root, {}, host_only=True), host)

    def test_runaway_advice_retries_once_and_never_caches_bad_clip(self):
        from fixed_openings import ADVICE
        with tempfile.TemporaryDirectory() as tmp:
            seen = []
            def render(text):
                seen.append(text)
                if text in ADVICE or text == ADVICE[0][:-1]+'。':
                    return [np.full(184320, .1)]
                return [np.full(48000, .1)]
            clips = load_openings(Path(tmp), {}, render, host_only=True)
            self.assertNotIn(ADVICE[0], clips)
            self.assertIn(ADVICE[1], clips)
            self.assertEqual(seen.count(ADVICE[0][:-1]+'。'), 1)
            self.assertEqual(load_openings(Path(tmp), {}, host_only=True), clips)

    def test_terminal_pause_only_changes_measured_native_clips(self):
        from serve_selected_voice import stream_phrase
        self.assertEqual(stream_phrase('你可以先明确会议的主题和重点，'), '你可以先明确会议的主题和重点。')
        for text in ('你可以先深呼吸，', '你可以先说说自己的感受，',
                     '你可以先明确会议的主题和重点，然后展开。', '今天14:30，'):
            self.assertEqual(stream_phrase(text), text)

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
