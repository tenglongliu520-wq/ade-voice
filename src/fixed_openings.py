# Only these built-in phrases may be written to disk. Never cache requests.
import hashlib
import json

PHRASES = (
    '你方便跟我调班吗？', '想跟你换个班，', '您现在方便吗？',
    '这段时间不好受吧？', '想跟您商量一下，', '谢谢你帮忙！', '这次多亏你了，',
)


# Keep the existing seven-clip browser bundle stable.
HOST_ONLY = ('实在不好意思，', '我想跟你说声抱歉。', '想跟你商量一下，')


def load_openings(root, manifest, render=None, *, host_only=False):
    import numpy as np
    # Change the namespace when the engine, sample format or reference changes.
    version = json.dumps(['native-q8-l16-24k-v1', manifest], sort_keys=True)
    folder = root/'cache'/'fixed-openings'
    if render:
        folder.mkdir(parents=True, exist_ok=True)
    clips = {}
    for phrase in (HOST_ONLY if host_only else PHRASES):
        path = folder/(hashlib.sha256((version+phrase).encode()).hexdigest()+'.pcm')
        if render:
            wave = np.concatenate(list(render(phrase)))
            if not np.isfinite(wave).all() or np.max(np.abs(wave)) < .001:
                raise ValueError('Invalid fixed clip')
            data = (np.clip(wave,-1,1)*32767).astype('>i2').tobytes()
            if not 12000 <= len(data) <= 384000:
                continue
            tmp = path.with_suffix('.tmp')
            tmp.write_bytes(hashlib.sha256(data).digest()+data)
            tmp.replace(path)
        try:
            if not 12032 <= path.stat().st_size <= 384032:
                continue
            raw = path.read_bytes()
        except OSError:
            continue
        data = raw[32:]
        if len(data)%2 == 0 and hashlib.sha256(data).digest() == raw[:32]:
            clips[phrase] = data
    return clips
