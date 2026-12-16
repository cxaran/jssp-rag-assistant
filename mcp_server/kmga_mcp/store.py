"""Base de soluciones: un índice SQLite de las corridas terminadas.

La fuente de verdad son las carpetas de ``data/runs/jobs``; esta base solo las
indexa para poder filtrarlas, ordenarlas y compararlas por sus valores
numéricos. Si se borra, se reconstruye sola a partir de esas carpetas.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
import threading

SCHEMA_VERSION = 2
COLUMNS = (
    "run_handle", "lab_run_id", "instance", "origin", "jobs", "machines", "operations",
    "instance_sha256", "logical_sha256", "variant", "mix", "n", "g", "seed", "replica", "cutoff", "backend",
    "status", "feasible", "makespan", "makespan_cutoff", "lb1", "gap_lb1_percent",
    "reference_value", "reference_kind", "gap_reference_percent", "generation", "seconds",
    "wall_seconds", "termination_reason", "optimality_certified", "lab_version",
    "started_at", "finished_at", "directory", "config_json",
)
ORDERINGS = {
    "makespan": "makespan IS NULL, makespan ASC, seconds ASC",
    "gap_reference": "gap_reference_percent IS NULL, gap_reference_percent ASC, seconds ASC",
    "seconds": "seconds IS NULL, seconds ASC",
    "recent": "finished_at DESC",
}
# Parámetros que definen el presupuesto de una corrida: si difieren, la comparación no es pareja.
BUDGET_KEYS = ("n", "g", "cutoff", "timeout", "stop_at_cutoff", "backend")
_IGNORED_IN_DIFF = {"checkpoint_every", "trace_populations", "export_details", "phase",
                    "certify_ticks", "cache", "cache_mb", "kernel", "validation"}


def _iso(path: Path) -> str | None:
    try:
        return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat(timespec="seconds")
    except OSError:
        return None


def _read(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


class SolutionStore:
    def __init__(self, runs_dir: Path, *, lab_version: str = ""):
        self.jobs_dir = Path(runs_dir) / "jobs"
        self.path = Path(runs_dir) / "solutions.sqlite"
        self.lab_version = lab_version
        self.lock = threading.RLock()
        Path(runs_dir).mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        with self.lock, self.db:
            # Dos clientes stdio pueden abrir el mismo índice durante la migración.
            self.db.execute("BEGIN IMMEDIATE")
            version = self.db.execute("PRAGMA user_version").fetchone()[0]
            if version == 1:
                self.db.execute("ALTER TABLE runs ADD COLUMN logical_sha256 TEXT")
            elif version != SCHEMA_VERSION:
                self.db.execute("DROP TABLE IF EXISTS runs")
            self.db.execute(
                "CREATE TABLE IF NOT EXISTS runs (run_handle TEXT PRIMARY KEY, "
                + ", ".join(f"{name}" for name in COLUMNS[1:]) + ")"
            )
            self.db.execute("CREATE INDEX IF NOT EXISTS runs_instance ON runs (instance, makespan)")
            self.db.execute("CREATE INDEX IF NOT EXISTS runs_logical ON runs (logical_sha256, makespan)")
            self.db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")

    def close(self) -> None:
        with self.lock:
            self.db.close()

    # ------------------------------------------------------------------ registro
    def sync(self) -> int:
        """Registra las corridas terminadas que aún no están en la base."""
        if not self.jobs_dir.is_dir():
            return 0
        with self.lock:
            # Reintentar filas heredadas sin identidad y resultados antes inaccesibles.
            known = {row[0] for row in self.db.execute(
                "SELECT run_handle FROM runs WHERE logical_sha256 IS NOT NULL "
                "AND (directory IS NOT NULL OR status = 'CANCELLED')")}
            added = 0
            for directory in self.jobs_dir.iterdir():
                if directory.name in known or not (directory / "state.json").is_file():
                    continue
                try:
                    record = self._record(directory)
                except (OSError, ValueError, KeyError):
                    continue  # carpeta incompleta o ajena: se vuelve a intentar en la siguiente pasada
                with self.db:
                    self.db.execute(
                        f"INSERT OR REPLACE INTO runs ({', '.join(COLUMNS)}) "
                        f"VALUES ({', '.join('?' for _ in COLUMNS)})",
                        [record.get(name) for name in COLUMNS],
                    )
                added += 1
            return added

    def _record(self, directory: Path) -> dict:
        request = _read(directory / "request.json")
        state = _read(directory / "state.json")
        config, shape = request["config"], request["instance"]
        reference = request.get("reference") or {}
        record = {
            "run_handle": directory.name,
            "instance": request.get("instance_id"),
            "origin": request.get("origin"),
            "jobs": shape["jobs"], "machines": shape["machines"], "operations": shape["operations"],
            "instance_sha256": request.get("input_sha256"),
            "logical_sha256": shape.get("logical_sha256"),
            **{key: config.get(key) for key in ("variant", "mix", "n", "g", "seed", "replica", "cutoff", "backend")},
            "status": state.get("status"),
            "feasible": 0,
            "reference_value": reference.get("value"),
            "reference_kind": reference.get("kind"),
            "lab_version": self.lab_version,
            "started_at": _iso(directory / "request.json"),
            "finished_at": _iso(directory / "state.json"),
            "config_json": json.dumps(config, sort_keys=True),
        }
        response = directory / "response.json"
        attempt = Path(_read(response)["directory"]) if response.is_file() else None
        if attempt is None or not (attempt / "result.json").is_file():
            if record["status"] in ("OK", "TIMEOUT", "NOT_APPLICABLE"):
                raise FileNotFoundError("El resultado de esta corrida aún no está disponible")
            return record
        result = _read(attempt / "result.json")
        record["logical_sha256"] = record["logical_sha256"] or result.get("logical_sha256")
        final, cutoff, bound = result.get("final") or {}, result.get("cutoff") or {}, result.get("bound") or {}
        makespan = final.get("makespan") if final.get("schedule") else None
        record.update({
            "lab_run_id": result.get("run_id"),
            "status": result.get("status", record["status"]),
            "feasible": int(makespan is not None),
            "makespan": makespan,
            "makespan_cutoff": cutoff.get("makespan") if cutoff.get("schedule") else None,
            "lb1": bound.get("value"),
            "gap_lb1_percent": final.get("gap_LB1"),
            "gap_reference_percent": (round(100 * (makespan - reference["value"]) / reference["value"], 4)
                                      if makespan is not None and reference.get("value") else None),
            "generation": final.get("generation"),
            "seconds": final.get("seconds"),
            "wall_seconds": result.get("wrapper_wall_seconds"),
            "backend": result.get("backend_effective") or record["backend"],
            "termination_reason": result.get("termination_reason"),
            "optimality_certified": int(bool(result.get("optimality_certified"))),
            "directory": str(attempt),
        })
        return record

    # ------------------------------------------------------------------ consulta
    @staticmethod
    def _view(row: sqlite3.Row) -> dict:
        data = {key: row[key] for key in row.keys() if key != "config_json"}
        data["feasible"] = bool(data["feasible"])
        data["optimality_certified"] = bool(data["optimality_certified"])
        for key in ("seconds", "wall_seconds", "gap_lb1_percent"):
            if isinstance(data[key], float):
                data[key] = round(data[key], 4)
        return data

    def count(self) -> int:
        with self.lock:
            return self.db.execute("SELECT COUNT(*) FROM runs").fetchone()[0]

    def search(self, *, instance=None, logical_sha256=None, variant=None, mix=None, min_jobs=None, max_jobs=None,
               min_machines=None, max_machines=None, feasible_only=True, order_by="makespan",
               limit=10) -> dict:
        if order_by not in ORDERINGS:
            raise ValueError(f"order_by debe ser uno de: {', '.join(ORDERINGS)}")
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 50:
            raise ValueError("limit debe estar entre 1 y 50")
        self.sync()
        where, values = [], []
        for column, operator, value in (
            ("instance", "= ? COLLATE NOCASE", instance), ("variant", "= ?", variant), ("mix", "= ?", mix),
            ("logical_sha256", "= ? COLLATE NOCASE", logical_sha256),
            ("jobs", ">= ?", min_jobs), ("jobs", "<= ?", max_jobs),
            ("machines", ">= ?", min_machines), ("machines", "<= ?", max_machines),
        ):
            if value is not None:
                where.append(f"{column} {operator}")
                values.append(value)
        if feasible_only:
            where.append("feasible = 1")
        clause = (" WHERE " + " AND ".join(where)) if where else ""
        with self.lock:
            total = self.db.execute(f"SELECT COUNT(*) FROM runs{clause}", values).fetchone()[0]
            rows = self.db.execute(
                f"SELECT * FROM runs{clause} ORDER BY {ORDERINGS[order_by]} LIMIT ?", [*values, limit]).fetchall()
        return {"matched": total, "returned": len(rows), "order_by": order_by,
                "registered_runs": self.count(), "runs": [self._view(row) for row in rows]}

    def get(self, handle: str) -> tuple[dict, dict] | None:
        self.sync()
        with self.lock:
            row = self.db.execute("SELECT * FROM runs WHERE run_handle = ?", [handle]).fetchone()
        return (self._view(row), json.loads(row["config_json"])) if row else None

    def compare(self, handles: list[str]) -> dict:
        if not isinstance(handles, list) or not 2 <= len(handles) <= 6 or len(set(handles)) != len(handles):
            raise ValueError("Indica entre 2 y 6 corridas distintas para comparar")
        found = []
        for handle in handles:
            entry = self.get(handle)
            if entry is None:
                raise ValueError(f"La corrida {handle} no está registrada o no ha terminado")
            found.append(entry)
        runs, configs = [entry[0] for entry in found], [entry[1] for entry in found]

        keys = sorted(set().union(*configs) - _IGNORED_IN_DIFF)
        differences = {key: [config.get(key) for config in configs] for key in keys
                       if len({json.dumps(config.get(key)) for config in configs}) > 1}

        warnings = []
        same_instance = self._same_instance(runs)
        all_feasible = all(run["feasible"] for run in runs)
        if not same_instance:
            warnings.append("Las corridas no usan la misma instancia o la misma versión de sus datos: "
                            "sus makespan no son comparables entre sí.")
        if not all_feasible:
            warnings.append("Al menos una corrida no tiene un horario factible validado.")
        budget = [key for key in BUDGET_KEYS if key in differences]
        if budget:
            warnings.append("El presupuesto de cómputo difiere en: " + ", ".join(budget) + ".")

        base = runs[0]
        against_first = []
        for run in runs[1:]:
            comparable = self._same_instance([base, run])
            both = comparable and run["makespan"] is not None and base["makespan"] is not None
            against_first.append({
                "run_handle": run["run_handle"],
                "makespan_difference": run["makespan"] - base["makespan"] if both else None,
                "makespan_change_percent": (round(100 * (run["makespan"] - base["makespan"]) / base["makespan"], 4)
                                            if both and base["makespan"] else None),
                "seconds_difference": (round(run["seconds"] - base["seconds"], 4)
                                       if comparable and run["seconds"] is not None and base["seconds"] is not None else None),
            })
        return {
            "runs": runs,
            "config_differences": differences,
            "same_config": not differences,
            "same_instance": same_instance,
            "baseline": base["run_handle"],
            "against_baseline": against_first,
            # Solo se nombra una mejor corrida cuando todas resuelven la misma instancia.
            "best_makespan": (min(runs, key=lambda run: run["makespan"])["run_handle"]
                              if same_instance and all_feasible else None),
            "warnings": warnings,
        }

    @staticmethod
    def _same_instance(runs: list[dict]) -> bool:
        logical = {run["logical_sha256"] for run in runs if run["logical_sha256"]}
        if len(logical) > 1:
            return False
        if all(run["logical_sha256"] for run in runs):
            return True
        # Un registro antiguo solo es comparable si se verifican los mismos bytes
        # en todos los registros, sin contradicción entre las identidades conocidas.
        raw = {run["instance_sha256"] for run in runs}
        return len(raw) == 1 and all(raw)
