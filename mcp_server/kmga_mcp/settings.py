"""Ubicación del laboratorio, del catálogo y de la carpeta de corridas.

Precedencia: argumento de línea de comandos, variable de entorno, archivo
``mcp_server/local.json`` y, al final, el valor por omisión del repositorio.
"""
from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path

SERVER_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = SERVER_ROOT.parent
LOCAL_FILE = SERVER_ROOT / "local.json"


class SettingsError(RuntimeError):
    """La configuración no permite arrancar el servidor."""


@dataclass(frozen=True)
class Settings:
    lab_root: Path
    runs_dir: Path
    catalog_dir: Path
    knowledge_dir: Path
    executable: Path | None = None


def _local_values() -> dict:
    if not LOCAL_FILE.is_file():
        return {}
    try:
        values = json.loads(LOCAL_FILE.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise SettingsError(f"No se pudo leer {LOCAL_FILE}: {error}") from error
    if not isinstance(values, dict):
        raise SettingsError(f"{LOCAL_FILE} debe contener un objeto JSON")
    return values


def resolve(*, lab_root=None, runs_dir=None, catalog_dir=None, knowledge_dir=None,
            executable=None) -> Settings:
    local = _local_values()

    def optional(argument, variable, key) -> Path | None:
        value = argument or os.environ.get(variable) or local.get(key)
        return Path(value).expanduser().resolve() if value else None

    def pick(argument, variable, key, default: Path) -> Path:
        return optional(argument, variable, key) or default.resolve()

    lab = optional(lab_root, "KMGA_LAB_ROOT", "lab_root")
    if lab is None:
        raise SettingsError(
            "Falta la ruta del laboratorio KM-GA. Indícala con --lab-root, con la variable "
            f"KMGA_LAB_ROOT o con la clave lab_root en {LOCAL_FILE}."
        )
    if not (lab / "python" / "ags_lab" / "runner.py").is_file():
        raise SettingsError(f"No se encontró el paquete ags_lab en {lab / 'python'}")

    catalog = pick(catalog_dir, "KMGA_CATALOG_DIR", "catalog_dir",
                   REPO_ROOT / "data" / "instances" / "classical")
    if not (catalog / "classical.json").is_file():
        raise SettingsError(f"No se encontró classical.json en {catalog}")

    runs = pick(runs_dir, "KMGA_RUNS_DIR", "runs_dir", REPO_ROOT / "data" / "runs")
    knowledge = pick(knowledge_dir, "KMGA_KNOWLEDGE_DIR", "knowledge_dir", REPO_ROOT / "data" / "knowledge")
    binary = optional(executable, "KMGA_EXECUTABLE", "executable")
    if binary is not None and not binary.is_file():
        raise SettingsError(f"No existe el ejecutable indicado: {binary}")
    return Settings(lab_root=lab, runs_dir=runs, catalog_dir=catalog, knowledge_dir=knowledge,
                    executable=binary)
