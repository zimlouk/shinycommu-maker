import json
import sys
import av


def probe_duration_ms(container, stream):
    if stream.duration is not None and stream.time_base is not None:
        return int(round(float(stream.duration * stream.time_base) * 1000))
    if container.duration is not None:
        return int(round(float(container.duration) / av.time_base * 1000))
    return None


def cmd_probe(path):
    with av.open(path) as container:
        audio_streams = [s for s in container.streams if s.type == "audio"]
        if not audio_streams:
            raise RuntimeError("No audio stream found")
        stream = audio_streams[0]
        dur_ms = probe_duration_ms(container, stream)
        if dur_ms is None:
            total_samples = 0
            sr = stream.rate or 48000
            for frame in container.decode(stream):
                total_samples += frame.samples
                if frame.sample_rate:
                    sr = frame.sample_rate
            dur_ms = int(round(total_samples / sr * 1000))
        return {
            "durationMs": dur_ms,
            "sampleRate": stream.rate,
            "channels": stream.channels,
            "codec": stream.codec_context.name,
        }


def cmd_transcode(src_path, dst_path):
    with av.open(src_path) as in_container:
        audio_streams = [s for s in in_container.streams if s.type == "audio"]
        if not audio_streams:
            raise RuntimeError("No audio stream found")
        in_stream = audio_streams[0]
        target_rate = 48000
        layout = "mono" if (in_stream.channels or 1) == 1 else "stereo"

        with av.open(dst_path, mode="w", format="ipod", options={"movflags": "faststart"}) as out_container:
            out_stream = out_container.add_stream("aac", rate=target_rate, layout=layout)
            out_stream.bit_rate = 192000 if layout == "stereo" else 128000
            resampler = av.AudioResampler(format="fltp", layout=layout, rate=target_rate)

            total_samples = 0
            for frame in in_container.decode(in_stream):
                for resampled in resampler.resample(frame):
                    resampled.pts = None
                    total_samples += resampled.samples
                    for packet in out_stream.encode(resampled):
                        out_container.mux(packet)

            for resampled in resampler.resample(None):
                resampled.pts = None
                total_samples += resampled.samples
                for packet in out_stream.encode(resampled):
                    out_container.mux(packet)

            for packet in out_stream.encode(None):
                out_container.mux(packet)

            dur_ms = int(round(total_samples / target_rate * 1000))
            return {
                "durationMs": dur_ms,
                "sampleRate": target_rate,
                "channels": 1 if layout == "mono" else 2,
                "codec": "aac",
            }


def main():
    if len(sys.argv) < 2:
        sys.stderr.write("Usage: pyav_transcode.py probe <file> | transcode <in> <out.m4a> | batch\n")
        sys.exit(2)
    cmd = sys.argv[1]
    if cmd == "probe" and len(sys.argv) >= 3:
        info = cmd_probe(sys.argv[2])
    elif cmd == "transcode" and len(sys.argv) >= 4:
        info = cmd_transcode(sys.argv[2], sys.argv[3])
    elif cmd == "batch":
        jobs = json.loads(sys.stdin.read() or "[]")
        results = []
        for job in jobs:
            op = job.get("op", "transcode")
            try:
                if op == "probe":
                    res = cmd_probe(job["src"])
                else:
                    res = cmd_transcode(job["src"], job["dst"])
                results.append({"ok": True, "id": job.get("id"), **res})
            except Exception as exc:
                results.append({"ok": False, "id": job.get("id"), "error": str(exc)})
        info = results
    else:
        raise RuntimeError(f"Unknown command: {cmd}")
    sys.stdout.write(json.dumps(info, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.stderr.write(str(exc) + "\n")
        sys.exit(1)
