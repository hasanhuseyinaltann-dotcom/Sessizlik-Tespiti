"""Ses Kayıtlarında Konuşma ve Sessizlik Bölümlerinin Tespiti — VAD kütüphanesi."""
from .audio_io import load_audio, save_wav
from .classifier import VADConfig, VADResult, detect
from .evaluate import evaluate
from .trim import trim_silence

__all__ = ["load_audio", "save_wav", "VADConfig", "VADResult", "detect", "evaluate", "trim_silence"]
__version__ = "1.0.0"
