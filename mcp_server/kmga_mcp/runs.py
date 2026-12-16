"""Gestión de corridas del laboratorio KM-GA.

El servidor no ejecuta ningún paso evolutivo ni copia código del laboratorio:
importa ``ags_lab`` desde su carpeta y delega cada corrida en ``GuiRun``, que la
lanza en un proceso aparte con el mismo ``run_one`` validado de la línea de
comandos. Aquí solo se resuelve la instancia, se arma la solicitud y se resume
el resultado para que quepa en el contexto de un LLM.
"""
from __future__ import annotations

from dataclasses import asdict, fields, replace
import hashlib
import importlib
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
import uuid

from .catalog import Catalog
from .knowledge import KnowledgeBase
from .settings import Settings
from .store import SolutionStore

MAX_INSTANCE_TEXT_BYTES = 8 * 1024 * 1024
HISTORY_POINTS = 40
MAX_SCHEDULE_OPERATIONS = 400
INTERRUPTED = "INTERRUPTED"
CONVENTION = ("job_id y step cuentan desde 1, igual que en el asistente; "
              "machine usa la numeración del archivo de la instancia")
_HANDLE = re.compile(r"[0-9a-f]{32}")
_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
_RESULT_FILES = ("result.json", "manifest.json", "history.csv", "schedule_final.csv",
                 "schedule_cutoff.csv", "gantt.svg", "clustering.json")


class _SubprocessWithoutStdin:
    """Sustituto de ``subprocess`` para el laboratorio: lanza los procesos sin entrada estándar.

    El laboratorio inicia cada corrida sin indicar ``stdin``, así que el proceso
    hereda la del servidor. Con el transporte stdio esa entrada es el canal MCP,
    y en Windows el proceso hijo queda detenido al arrancar mientras el servidor
    espera el siguiente mensaje: la corrida solo avanzaría cuando el cliente
    volviera a escribir. Se corrige aquí, en memoria, para no modificar los
    archivos del laboratorio.
    """

    def __init__(self, module):
        self._module = module

    def __getattr__(self, name):
        return getattr(self._module, name)

    def Popen(self, *args, **kwargs):
        kwargs.setdefault("stdin", self._module.DEVNULL)
        return self._module.Popen(*args, **kwargs)


class Lab:
    """Módulos del laboratorio, importados desde su carpeta sin modificarla."""

    def __init__(self, root: Path):
        # El laboratorio calcula la identidad de cada corrida a partir de sus
        # fuentes: no se escribe nada dentro de él, ni siquiera bytecode.
        sys.dont_write_bytecode = True
        os.environ.setdefault("PYTHONDONTWRITEBYTECODE", "1")
        python_dir = str(root / "python")
        if python_dir not in sys.path:
            sys.path.insert(0, python_dir)
        self.version = importlib.import_module("ags_lab").__version__
        self.data = importlib.import_module("ags_lab.data")
        self.runner = importlib.import_module("ags_lab.runner")
        self.jobs = importlib.import_module("ags_lab.gui_jobs")
        self.jobs.subprocess = _SubprocessWithoutStdin(self.jobs.subprocess)


def _read_json(path: Path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def _rounded(value, digits=4):
    return round(value, digits) if isinstance(value, float) else value


class RunManager:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.lab = Lab(settings.lab_root)
        self.catalog = Catalog(settings.catalog_dir)
        self.knowledge = KnowledgeBase(settings.knowledge_dir)
        self.store = SolutionStore(settings.runs_dir, lab_version=self.lab.version)
        self.store.sync()
        self.jobs_dir = settings.runs_dir / "jobs"
        self.uploads_dir = settings.runs_dir / "uploads"
        self.lock = threading.RLock()
        self.runs: dict = {}
        config = self.lab.runner.Config
        self.config_fields = {field.name for field in fields(config)}
        # Valores del laboratorio; solo cambia lo que hace manejable una corrida
        # interactiva: avance cada 10 generaciones y traza resumida de poblaciones.
        self.defaults = replace(config(), checkpoint_every=10, trace_populations=False)

    # ------------------------------------------------------------------ inicio
    def default_config(self) -> dict:
        return asdict(self.defaults)

    def start(self, *, instance=None, instance_text=None, config=None) -> dict:
        values = {key: value for key, value in (config or {}).items() if value is not None}
        unknown = sorted(set(values) - self.config_fields)
        if unknown:
            raise ValueError(
                f"Parámetros desconocidos: {', '.join(unknown)}. "
                f"Admitidos: {', '.join(sorted(self.config_fields))}"
            )
        if values.get("phase") == "confirmatory":
            raise ValueError("La fase confirmatoria requiere un plan preregistrado del laboratorio")
        candidate = replace(self.defaults, **values)
        try:
            candidate.validate()
        except TypeError as error:
            raise ValueError(f"Configuración inválida: {error}") from error

        source = self._resolve_instance(instance, instance_text)
        normalized = self.lab.data.load(source["path"])
        if normalized["jobs"] < 4:
            raise ValueError("El algoritmo genético requiere al menos 4 trabajos")
        if candidate.variant.startswith("AGS-ORIG") and not normalized["orig_compatible"]:
            raise ValueError("Las variantes AGS-ORIG no admiten rutas reentrantes; usa AGS-OPU o AGS-OPU-KM")
        # Fallar antes de crear la carpeta si no hay ejecutable compilado.
        self.lab.runner.select_executable(candidate.backend, self.settings.executable)

        with self.lock:
            active = next((job for job in self.runs.values() if job.status in self.lab.jobs.ACTIVE), None)
            if active is not None:
                raise ValueError(
                    f"Ya hay una corrida en curso ({active.id}). El laboratorio ejecuta una a la vez: "
                    "espera a que termine o cancélala."
                )
            handle = uuid.uuid4().hex
            request = {
                "schema": "kmga-mcp-request-v1",
                "input": str(source["path"]),
                "instance_id": source["name"],
                "config": asdict(candidate),
                "load_options": {"text_machine_base": "auto", "text_format": "auto"},
                "instance": {key: normalized[key] for key in ("jobs", "machines", "operations", "logical_sha256")},
                "input_sha256": normalized["file_sha256"],
                "machine_base": (normalized.get("text_import") or {}).get("machine_base", 0),
                "reference": source["reference"],
                "origin": source["origin"],
            }
            self.jobs_dir.mkdir(parents=True, exist_ok=True)
            job = self.lab.jobs.GuiRun(handle, self.jobs_dir / handle, source["name"], candidate,
                                       request, self.settings.executable)
            job.start()
            self.runs[handle] = job
        return self._status_view(job.snapshot(), request)

    def describe_instance(self, instance=None, instance_text=None) -> dict:
        """Resuelve la identidad con el mismo lector que start, sin registrar ni ejecutar una corrida."""
        with tempfile.TemporaryDirectory() as scratch:
            source = self._resolve_instance(instance, instance_text, upload_root=Path(scratch))
            normalized = self.lab.data.load(source["path"])
        return {"instance": source["name"], "origin": source["origin"], "reference": source["reference"],
                **{key: normalized[key] for key in ("logical_sha256", "jobs", "machines")}}

    def _resolve_instance(self, instance, instance_text, *, upload_root=None) -> dict:
        if instance_text is None:
            entry = self.catalog.find(instance)
            return {**entry, "origin": "catalog"}
        if not isinstance(instance_text, str) or not instance_text.strip():
            raise ValueError("instance_text debe contener la instancia en texto")
        content = instance_text.encode("utf-8")
        if len(content) > MAX_INSTANCE_TEXT_BYTES:
            raise ValueError("El texto de la instancia excede 8 MiB")
        name = Path(str(instance or "instancia").replace("\\", "/")).stem
        if not _NAME.fullmatch(name):
            raise ValueError("El nombre de la instancia solo admite letras, dígitos, punto, guion y guion bajo")
        directory = (upload_root or self.uploads_dir) / hashlib.sha256(content).hexdigest()[:16]
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / f"{name}.txt"
        if not path.is_file() or path.read_bytes() != content:
            path.write_bytes(content)
        return {"name": name, "path": path, "reference": None, "origin": "instance_text"}

    # ------------------------------------------------------------------ consulta
    def status(self, handle: str) -> dict:
        snapshot, request, _ = self._locate(handle)
        view = self._status_view(snapshot, request)
        if view["finished"]:
            self.store.sync()
        return view

    def cancel(self, handle: str) -> dict:
        with self.lock:
            job = self.runs.get(self._checked(handle))
        if job is None:
            snapshot, request, _ = self._locate(handle)
            return self._status_view(snapshot, request) | {"message": "La corrida ya no está en ejecución"}
        return self._status_view(job.cancel(), job.request)

    def result(self, handle: str, *, endpoint="final", include_schedule=False, job_id=None,
               machine_start=0, machine_limit=20, max_operations=MAX_SCHEDULE_OPERATIONS, operation_offset=0) -> dict:
        if endpoint not in ("final", "cutoff"):
            raise ValueError("endpoint debe ser final o cutoff")
        snapshot, request, attempt = self._locate(handle)
        view = self._status_view(snapshot, request)
        if not view["finished"] or attempt is None or not (attempt / "result.json").is_file():
            message = ("La corrida sigue en curso; consulta su estado y vuelve a pedir el resultado al terminar"
                       if not view["finished"] else "La corrida terminó sin dejar un resultado completo")
            return view | {"available": False, "message": message}

        result = _read_json(attempt / "result.json")
        jobs = self.lab.jobs
        final, cutoff = result.get("final"), result.get("cutoff")
        bound = result.get("bound") or {}
        reference = request.get("reference")
        chosen = result.get(endpoint) or {}
        schedule = chosen.get("schedule")
        makespan = chosen.get("makespan") if schedule else None
        full_history = result.get("history", [])
        history = [{"generation": row["generation"], "best": row["best"], "seconds": _rounded(row.get("seconds"))}
                   for row in jobs.sample_history(full_history, HISTORY_POINTS)]
        improvements = []
        for row in full_history:
            if not improvements or row["best"] < improvements[-1]["best"]:
                improvements.append({"generation": row["generation"], "best": row["best"]})

        answer = view | {
            "available": True,
            "status": result["status"],
            "lab_run_id": result.get("run_id"),
            "attempt": result.get("attempt"),
            "lab_version": self.lab.version,
            "instance_shape": request["instance"],
            "config": request["config"],
            "run_seed": result.get("run_seed"),
            "termination_reason": result.get("termination_reason"),
            "backend_effective": result.get("backend_effective"),
            "optimality_certified": result.get("optimality_certified"),
            "error": result.get("error"),
            "feasible": bool(schedule),
            "endpoint": endpoint,
            "final": self._endpoint(jobs.endpoint_summary(final)),
            "cutoff": self._endpoint(jobs.endpoint_summary(cutoff)),
            "bound_LB1": {"value": bound.get("value"), "certified": bound.get("certified")} if bound else None,
            "reference": reference,
            "gap_reference_percent": (round(100 * (makespan - reference["value"]) / reference["value"], 4)
                                      if makespan is not None and reference else None),
            "wall_seconds": _rounded(result.get("wrapper_wall_seconds"), 3),
            "history": history,
            "history_total": len(full_history),
            "improvements": improvements,
            "last_generation": full_history[-1]["generation"] if full_history else result.get("terminal_generation"),
            "job_completion_times": self._job_completion(schedule),
            "last_operations": self._last_operations(schedule, request),
            "convention": CONVENTION,
            "directory": str(attempt),
            "files": [name for name in _RESULT_FILES if (attempt / name).is_file()],
        }
        if include_schedule:
            answer["schedule"] = self._schedule_page(
                schedule, request, job_id=job_id, machine_start=machine_start,
                machine_limit=machine_limit, max_operations=max_operations, operation_offset=operation_offset)
        return answer

    # ------------------------------------------------------------------ apoyo
    @staticmethod
    def _endpoint(summary: dict) -> dict:
        return {key: _rounded(value) for key, value in summary.items()}

    @staticmethod
    def _job_completion(schedule) -> dict | None:
        if not schedule:
            return None
        ends: dict[int, int] = {}
        for op in schedule["operations"]:
            ends[op["job"]] = max(ends.get(op["job"], 0), op["end"])
        return {str(job + 1): ends[job] for job in sorted(ends)}

    @staticmethod
    def _last_operations(schedule, request) -> list | None:
        """Operaciones que terminan en el makespan: responden «¿dónde termina el último trabajo?»."""
        if not schedule:
            return None
        base = request.get("machine_base", 0)
        return [{"job_id": op["job"] + 1, "step": op["position"] + 1, "machine": op["machine"] + base,
                 "start": op["start"], "end": op["end"]}
                for op in schedule["operations"] if op["end"] == schedule["makespan"]]

    @staticmethod
    def _schedule_page(schedule, request, *, job_id, machine_start, machine_limit, max_operations, operation_offset=0) -> dict:
        if not schedule:
            raise ValueError("Este endpoint no tiene un horario validado")
        shape, base = request["instance"], request.get("machine_base", 0)
        for name, value in (("machine_start", machine_start), ("machine_limit", machine_limit),
                            ("max_operations", max_operations), ("operation_offset", operation_offset)):
            if isinstance(value, bool) or not isinstance(value, int):
                raise ValueError(f"{name} debe ser un entero")
        if not 0 <= machine_start < shape["machines"] or not 1 <= machine_limit <= 50:
            raise ValueError("Página de máquinas fuera de rango")
        if not 1 <= max_operations <= 2000:
            raise ValueError("max_operations debe estar entre 1 y 2000")
        if operation_offset < 0:
            raise ValueError("operation_offset debe ser no negativo")
        if job_id is not None and (isinstance(job_id, bool) or not isinstance(job_id, int)
                                   or not 1 <= job_id <= shape["jobs"]):
            raise ValueError(f"job_id debe estar entre 1 y {shape['jobs']}")
        selected = [op for op in schedule["operations"]
                    if machine_start <= op["machine"] < machine_start + machine_limit
                    and (job_id is None or op["job"] == job_id - 1)]
        # Un solo trabajo se lee mejor en el orden de su ruta; varios, máquina por máquina.
        selected.sort(key=(lambda op: op["position"]) if job_id is not None
                      else (lambda op: (op["machine"], op["start"], op["job"])))
        page = selected[operation_offset:operation_offset + max_operations]
        next_offset = operation_offset + len(page)
        return {
            "makespan": schedule["makespan"],
            "total_operations": len(schedule["operations"]),
            "matched_operations": len(selected),
            "truncated": next_offset < len(selected),
            "operation_offset": operation_offset,
            "next_operation_offset": next_offset if next_offset < len(selected) else None,
            "machine_start": machine_start,
            "machine_limit": min(machine_limit, shape["machines"] - machine_start),
            "total_machines": shape["machines"],
            "operations": [{"job_id": op["job"] + 1, "step": op["position"] + 1, "machine": op["machine"] + base,
                            "start": op["start"], "end": op["end"]} for op in page],
        }

    def _checked(self, handle) -> str:
        if not isinstance(handle, str) or not _HANDLE.fullmatch(handle):
            raise ValueError("Identificador de corrida inválido")
        return handle

    def _locate(self, handle):
        """Devuelve (estado, solicitud, carpeta del intento); sobrevive a un reinicio del servidor."""
        handle = self._checked(handle)
        with self.lock:
            job = self.runs.get(handle)
        if job is not None:
            return job.snapshot(), job.request, job.attempt
        directory = self.jobs_dir / handle
        if not (directory / "request.json").is_file():
            raise ValueError(f"No existe la corrida {handle}")
        request = _read_json(directory / "request.json")
        response = directory / "response.json"
        attempt = Path(_read_json(response)["directory"]) if response.is_file() else None
        state = directory / "state.json"
        if state.is_file():
            snapshot = _read_json(state)
        else:
            snapshot = {"id": handle, "instance_id": request.get("instance_id"), "status": INTERRUPTED,
                        "stage": "El servidor se detuvo antes de que la corrida terminara",
                        "elapsed_seconds": None, "progress": {}, "error": None}
        return snapshot, request, attempt

    def _status_view(self, snapshot: dict, request: dict) -> dict:
        progress = snapshot.get("progress") or {}
        status = snapshot["status"]
        return {
            "run_handle": snapshot["id"],
            "instance": request.get("instance_id") or snapshot.get("instance_id"),
            "logical_sha256": (request.get("instance") or {}).get("logical_sha256"),
            "origin": request.get("origin"),
            "status": status,
            "stage": snapshot.get("stage"),
            "finished": status not in self.lab.jobs.ACTIVE,
            "elapsed_seconds": _rounded(snapshot.get("elapsed_seconds"), 3),
            "progress": {key: progress.get(key) for key in
                         ("generation", "max_generation", "evaluations", "best_makespan", "backend_effective")},
            "error": snapshot.get("error"),
        }

    def close(self) -> None:
        with self.lock:
            jobs = list(self.runs.values())
        for job in jobs:
            job.close()
        self.store.close()
