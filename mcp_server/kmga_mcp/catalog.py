"""Catálogo de instancias clásicas (``classical.json``) y sus valores de referencia."""
from __future__ import annotations

import json
from pathlib import Path


class Catalog:
    def __init__(self, directory: Path):
        self.directory = Path(directory).resolve()
        entries = json.loads((self.directory / "classical.json").read_text(encoding="utf-8-sig"))
        self._by_name = {entry["name"].lower(): entry for entry in entries}
        self._by_path = {entry["path"].lower(): entry for entry in entries}
        self._by_stem = {Path(entry["path"]).stem.lower(): entry for entry in entries}

    def __len__(self) -> int:
        return len(self._by_name)

    def find(self, reference: str) -> dict:
        """Acepta el nombre (``ft06``), la ruta del catálogo (``ft/ft06.txt``) o el archivo (``ft06.txt``)."""
        if not isinstance(reference, str) or not reference.strip():
            raise ValueError("Indica el nombre de una instancia del catálogo, por ejemplo ft06")
        key = reference.strip().replace("\\", "/").lower()
        entry = (self._by_name.get(key) or self._by_path.get(key)
                 or self._by_name.get(Path(key).stem) or self._by_stem.get(Path(key).stem))
        if entry is None:
            raise ValueError(
                f"La instancia {reference!r} no está en el catálogo de {len(self)} instancias. "
                "Usa un nombre como ft06, la01, ta01 o dmu01, o envía el texto en instance_text."
            )
        path = (self.directory / entry["path"]).resolve()
        if self.directory not in path.parents or not path.is_file():
            raise ValueError(f"El archivo de la instancia {entry['name']} no está disponible")
        return {"name": entry["name"], "path": path, "reference": reference_values(entry)}


def reference_values(entry: dict) -> dict | None:
    """Óptimo conocido o, si la instancia sigue abierta, sus cotas publicadas."""
    optimum = entry.get("optimum")
    if isinstance(optimum, int) and not isinstance(optimum, bool):
        return {"kind": "optimum", "value": optimum, "source": "classical.json"}
    bounds = entry.get("bounds") or {}
    upper, lower = bounds.get("upper"), bounds.get("lower")
    if isinstance(upper, int) and not isinstance(upper, bool):
        return {"kind": "best_known_upper_bound", "value": upper, "lower_bound": lower,
                "source": "classical.json"}
    return None
