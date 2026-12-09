"""Bounded passive assessment media validation; no executable uploads."""

import io
import wave
import struct


def wav_metadata(content: bytes) -> dict:
    if len(content) < 44 or content[:4] != b"RIFF" or content[8:12] != b"WAVE":
        raise ValueError("Use an uncompressed WAV audio file.")
    try:
        with wave.open(io.BytesIO(content), "rb") as audio:
            channels, rate, frames, width = (
                audio.getnchannels(),
                audio.getframerate(),
                audio.getnframes(),
                audio.getsampwidth(),
            )
            if (
                channels not in (1, 2)
                or not 8000 <= rate <= 96000
                or width not in (1, 2, 3, 4)
                or not 0 < frames <= rate * 15 * 60
            ):
                raise ValueError("Audio must be mono/stereo PCM, up to15 minutes.")
            if len(audio.readframes(frames)) != frames * channels * width:
                raise ValueError("The WAV file is incomplete.")
            return {
                "duration_seconds": round(frames / rate, 3),
                "sample_rate": rate,
                "channels": channels,
            }
    except (wave.Error, EOFError, OSError, struct.error):
        raise ValueError("The WAV file could not be verified.") from None
