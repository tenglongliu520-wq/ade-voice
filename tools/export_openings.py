# Export only the reviewed, fixed 05/Y07 phrases, never session audio.
import hashlib
import io
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'src'))
from fixed_openings import HOST_ONLY, PHRASES, load_openings


def encode(pcm):
    import numpy as np
    import soundfile as sf
    samples = np.frombuffer(pcm, dtype='>i2').astype('int16')
    stream = io.BytesIO()
    sf.write(stream, samples, 24000, format='MP3')
    stream.seek(0)
    decoded, rate = sf.read(stream)
    if rate != 24000 or len(decoded) != len(samples) or not np.corrcoef(samples, decoded)[0, 1] > .97:
        raise ValueError('Invalid fixed opening encode')
    return stream.getvalue()


def export(root, public, extra=False, mp3=False):
    names = HOST_ONLY if extra else PHRASES
    manifest = json.loads((root/'voices/selected.json').read_text(encoding='utf-8-sig'))
    clips = load_openings(root, manifest, host_only=extra)
    if mp3:
        clips = {name: encode(clips[name]) for name in names}
    data = b''.join(clips[text] for text in names)
    digest = hashlib.sha256(data).hexdigest()
    target = public/'voice-05'/('openings-'+digest+'.bin')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return [digest, [len(clips[t]) for t in names]]


if __name__ == '__main__':
    print(json.dumps(export(Path(sys.argv[1]), Path(sys.argv[2]),
                            extra='--extra' in sys.argv[3:], mp3='--mp3' in sys.argv[3:])))
