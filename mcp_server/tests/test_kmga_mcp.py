"""Pruebas del servidor MCP de KM-GA.

Las de integración lanzan una corrida real y corta del laboratorio a través del
protocolo MCP (transporte stdio), igual que lo hará el gateway. Se omiten si no
hay laboratorio configurado.

    py -3.11 -m pytest mcp_server/tests -q
"""
from __future__ import annotations

import json
from pathlib import Path
import sqlite3
import sys
import time

import anyio
import pytest

SERVER_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_ROOT))

from kmga_mcp.catalog import Catalog, reference_values  # noqa: E402
from kmga_mcp.knowledge import KnowledgeBase  # noqa: E402
from kmga_mcp.settings import SettingsError, resolve  # noqa: E402
from kmga_mcp.store import COLUMNS, SolutionStore  # noqa: E402

CATALOG_DIR = SERVER_ROOT.parent / "data" / "instances" / "classical"


def test_catalogo_resuelve_nombre_ruta_y_archivo():
    catalog = Catalog(CATALOG_DIR)
    assert len(catalog) == 242
    for reference in ("ft06", "FT06", "ft/ft06.txt", "ft06.txt"):
        entry = catalog.find(reference)
        assert entry["name"] == "ft06"
        assert entry["path"].name == "ft06.txt"
        assert entry["reference"] == {"kind": "optimum", "value": 55, "source": "classical.json"}
    for index in range(1, 5):
        expected = catalog.find(f"yn{index}")
        for alias in (f"yn0{index}", f"yn0{index}.txt", f"yn/yn0{index}.txt"):
            assert catalog.find(alias) == expected


def test_catalogo_rechaza_rutas_fuera_del_catalogo():
    catalog = Catalog(CATALOG_DIR)
    for reference in ("../../../README.md", "C:/Windows/win.ini", "no_existe", ""):
        with pytest.raises(ValueError):
            catalog.find(reference)


def test_referencia_de_instancia_abierta_usa_la_cota_superior():
    reference = reference_values({"optimum": None, "bounds": {"upper": 1594, "lower": 1541}})
    assert reference == {"kind": "best_known_upper_bound", "value": 1594, "lower_bound": 1541,
                         "source": "classical.json"}


def test_sync_reintenta_una_corrida_que_estaba_incompleta(tmp_path):
    job = tmp_path / "jobs" / "historial"
    attempt = job / "attempt"
    attempt.mkdir(parents=True)
    shape = {"jobs": 4, "machines": 1, "operations": 4, "logical_sha256": "a" * 64}
    (job / "request.json").write_text(json.dumps({"config": {}, "instance": shape, "instance_id": "prueba"}))
    (job / "state.json").write_text('{"status":"OK"}')
    (job / "response.json").write_text(json.dumps({"directory": str(attempt)}))
    store = SolutionStore(tmp_path)
    try:
        assert store.search(feasible_only=False)["matched"] == 0
        (attempt / "result.json").write_text(json.dumps({
            "status": "OK", "final": {"makespan": 7, "schedule": {"makespan": 7}}}))
        rows = store.search(logical_sha256=shape["logical_sha256"])["runs"]
        assert len(rows) == 1 and rows[0]["makespan"] == 7
    finally:
        store.close()


def test_migracion_conserva_y_completa_el_indice_anterior(tmp_path):
    job = tmp_path / "jobs" / "previa"
    job.mkdir(parents=True)
    with sqlite3.connect(tmp_path / "solutions.sqlite") as db:
        legacy = [name for name in COLUMNS[1:] if name != "logical_sha256"]
        db.execute("CREATE TABLE runs (run_handle TEXT PRIMARY KEY, " + ",".join(legacy) + ")")
        db.execute("INSERT INTO runs(run_handle,status,feasible,config_json) VALUES ('previa','CANCELLED',0,'{}')")
        db.execute("PRAGMA user_version=1")
    store = SolutionStore(tmp_path)
    try:
        assert store.count() == 1 and store.get("previa")[0]["status"] == "CANCELLED"
        shape = {"jobs": 6, "machines": 6, "operations": 36, "logical_sha256": "b" * 64}
        (job / "request.json").write_text(json.dumps({"config": {}, "instance": shape}))
        (job / "state.json").write_text('{"status":"CANCELLED"}')
        found = store.search(logical_sha256=shape["logical_sha256"], feasible_only=False)
        assert [run["run_handle"] for run in found["runs"]] == ["previa"]
    finally:
        store.close()


def test_equivalencia_exige_logica_compatible_o_bytes_identicos():
    def entry(raw, logical):
        return {"instance_sha256": raw, "logical_sha256": logical}
    same = SolutionStore._same_instance
    assert same([entry("x", "h"), entry("y", "h")])
    assert same([entry("x", "h"), entry("x", None)])
    assert not same([entry("x", "h"), entry("x", "k")])
    assert not same([entry("x", "h"), entry("y", None)])
    assert not same([entry(None, None), entry(None, None)])


def test_configuracion_exige_un_laboratorio_valido(tmp_path):
    with pytest.raises(SettingsError):
        resolve(lab_root=tmp_path)


def test_conocimiento_recupera_la_seccion_pertinente_con_su_fuente():
    knowledge = KnowledgeBase(SERVER_ROOT.parent / "data" / "knowledge")
    for query, section in (
        ("¿Qué significa la mezcla D?", "Mezcla de la población inicial"),
        ("brecha contra LB1", "Brecha contra LB1"),
        ("¿cuándo son comparables dos corridas?", "Cuándo dos corridas son comparables"),
        ("mutación por tramos", "Mutación progresiva"),
    ):
        best = knowledge.search(query, 3)["fragments"][0]
        assert best["section"] == section, (query, best["section"])
        assert best["source"].startswith("data/knowledge/") and best["source"].endswith(".md")
    # Sin evidencia no se devuelve nada: el asistente debe decir que no la tiene.
    assert knowledge.search("consumo de combustible", 3)["fragments"] == []


def test_conocimiento_detecta_documentos_nuevos(tmp_path):
    knowledge = KnowledgeBase(tmp_path)
    assert knowledge.search("prioridad", 3)["fragments"] == []
    (tmp_path / "preferencias.md").write_text(
        "# Preferencias\n\n## Trabajos urgentes\n\nEl trabajo 2 tiene prioridad alta.\n", encoding="utf-8")
    found = knowledge.search("prioridad de los trabajos urgentes", 3)["fragments"]
    assert [item["section"] for item in found] == ["Trabajos urgentes"]


# --------------------------------------------------------------- integración
try:
    SETTINGS = resolve()
except SettingsError:
    SETTINGS = None

needs_lab = pytest.mark.skipif(SETTINGS is None, reason="No hay laboratorio KM-GA configurado")


async def _session(runs_dir, body):
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client

    parameters = StdioServerParameters(
        command=sys.executable,
        args=[str(SERVER_ROOT / "run_server.py"), "--runs-dir", str(runs_dir)],
    )
    async with stdio_client(parameters) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            return await body(session)


def _payload(result):
    assert not result.isError, result.content
    return json.loads(result.content[0].text)


async def _wait_finished(session, handle, limit=120):
    deadline = time.monotonic() + limit
    while time.monotonic() < deadline:
        status = _payload(await session.call_tool("kmga_get_run_status", {"run_handle": handle}))
        if status["finished"]:
            return status
        await anyio.sleep(0.3)
    raise AssertionError("La corrida no terminó a tiempo")


@needs_lab
def test_corrida_completa_de_ft06_por_mcp(tmp_path):
    async def body(session):
        tools = {tool.name for tool in (await session.list_tools()).tools}
        assert tools == {"kmga_describe_instance", "kmga_start_run", "kmga_get_run_status", "kmga_get_run_result", "kmga_cancel_run",
                         "kmga_search_runs", "kmga_compare_runs", "kmga_search_knowledge"}
        described = _payload(await session.call_tool("kmga_describe_instance", {"instance": "ft06"}))
        text = (CATALOG_DIR / "ft/ft06.txt").read_text(encoding="utf-8-sig") + "\n"
        uploaded = _payload(await session.call_tool("kmga_describe_instance", {"instance": "alias", "instance_text": text}))
        assert described["logical_sha256"] == uploaded["logical_sha256"]
        assert described["origin"] == "catalog" and uploaded["origin"] == "instance_text"
        assert not (tmp_path / "jobs").exists() and not (tmp_path / "uploads").exists()
        empty = _payload(await session.call_tool("kmga_search_runs", {"instance": "ft06"}))
        assert empty["matched"] == 0 and empty["runs"] == []

        started = _payload(await session.call_tool("kmga_start_run", {
            "instance": "ft06", "variant": "AGS-OPU-KM", "mix": "D", "n": 20, "g": 30, "seed": 7}))
        handle = started["run_handle"]
        assert started["instance"] == "ft06" and not started["finished"]

        # Una sola llamada con espera basta: no hace falta sondear.
        status = _payload(await session.call_tool("kmga_get_run_status", {"run_handle": handle, "wait_seconds": 45}))
        assert status["finished"] and status["status"] == "OK", status
        for event in (started, status):
            assert event["logical_sha256"] == described["logical_sha256"] and event["origin"] == "catalog"

        result = _payload(await session.call_tool("kmga_get_run_result", {
            "run_handle": handle, "include_schedule": True, "job_id": 2}))
        last = result["last_operations"]
        assert last and all(op["end"] == result["final"]["makespan"] for op in last)
        assert result["available"] and result["feasible"]
        makespan = result["final"]["makespan"]
        assert makespan >= 55  # óptimo conocido de ft06
        assert result["reference"]["value"] == 55
        assert result["gap_reference_percent"] == pytest.approx(100 * (makespan - 55) / 55, abs=1e-3)
        assert result["bound_LB1"]["value"] <= makespan
        assert max(result["job_completion_times"].values()) == makespan
        assert set(result["job_completion_times"]) == {"1", "2", "3", "4", "5", "6"}
        assert result["config"]["n"] == 20 and result["config"]["g"] == 30

        by_step = result["schedule"]["operations"]
        assert result["logical_sha256"] == described["logical_sha256"] and result["origin"] == "catalog"
        assert result["last_generation"] == result["history"][-1]["generation"]
        assert result["improvements"][-1]["best"] == makespan
        assert all(a["best"] > b["best"] for a, b in zip(result["improvements"], result["improvements"][1:]))
        paged = []
        offset = 0
        while offset is not None:
            page = _payload(await session.call_tool("kmga_get_run_result", {
                "run_handle": handle, "include_schedule": True, "job_id": 2, "max_operations": 2,
                "operation_offset": offset}))["schedule"]
            paged.extend(page["operations"])
            offset = page["next_operation_offset"]
        assert paged == by_step
        assert len(by_step) == 6 and {op["job_id"] for op in by_step} == {2}
        assert [op["step"] for op in by_step] == [1, 2, 3, 4, 5, 6]
        # Ruta del trabajo 2 en ft06: máquinas 1 2 4 5 0 3 con duraciones 8 5 10 10 10 4.
        assert [op["machine"] for op in by_step] == [1, 2, 4, 5, 0, 3]
        assert [op["end"] - op["start"] for op in by_step] == [8, 5, 10, 10, 10, 4]
        assert all(a["end"] <= b["start"] for a, b in zip(by_step, by_step[1:]))
        assert result["job_completion_times"]["2"] == by_step[-1]["end"]

        # Base de soluciones: una segunda corrida con más presupuesto y otra semilla.
        second = _payload(await session.call_tool("kmga_start_run", {
            "instance": "ft06", "variant": "AGS-OPU-KM", "mix": "D", "n": 40, "g": 60, "seed": 8}))
        await _wait_finished(session, second["run_handle"])
        found = _payload(await session.call_tool("kmga_search_runs", {"logical_sha256": described["logical_sha256"]}))
        assert found["matched"] == 2 and found["registered_runs"] == 2
        makespans = [run["makespan"] for run in found["runs"]]
        assert makespans == sorted(makespans) and makespan in makespans
        assert all(run["feasible"] and run["reference_value"] == 55 and run["directory"] for run in found["runs"])
        assert _payload(await session.call_tool("kmga_search_runs", {"min_jobs": 10}))["matched"] == 0
        assert _payload(await session.call_tool("kmga_search_runs", {"variant": "AGS-OPU"}))["matched"] == 0

        compared = _payload(await session.call_tool("kmga_compare_runs", {
            "run_handles": [handle, second["run_handle"]]}))
        assert compared["baseline"] == handle
        assert compared["config_differences"] == {"g": [30, 60], "n": [20, 40], "seed": [7, 8]}
        other = next(run for run in found["runs"] if run["run_handle"] == second["run_handle"])
        assert compared["against_baseline"][0]["makespan_difference"] == other["makespan"] - makespan
        assert compared["best_makespan"] == found["runs"][0]["run_handle"]
        assert any("presupuesto" in warning for warning in compared["warnings"])

        fragment = _payload(await session.call_tool("kmga_search_knowledge", {"query": "mezcla D"}))["fragments"][0]
        assert fragment["source"] == "data/knowledge/parametros-kmga.md"
        return handle

    handle = anyio.run(_session, tmp_path, body)

    # Tras reiniciar el servidor, el resultado se recupera desde disco.
    async def after_restart(session):
        result = _payload(await session.call_tool("kmga_get_run_result", {"run_handle": handle}))
        assert result["available"] and result["status"] == "OK"
        unknown = await session.call_tool("kmga_get_run_status", {"run_handle": "0" * 32})
        assert unknown.isError
        assert _payload(await session.call_tool("kmga_search_runs", {"instance": "ft06"}))["matched"] == 2
        # La base es un índice: si se pierde, se reconstruye desde las carpetas de las corridas.
        return True

    anyio.run(_session, tmp_path, after_restart)
    (tmp_path / "solutions.sqlite").unlink()

    async def after_rebuild(session):
        assert _payload(await session.call_tool("kmga_search_runs", {"instance": "ft06"}))["matched"] == 2

    anyio.run(_session, tmp_path, after_rebuild)


@needs_lab
def test_parametros_invalidos_no_lanzan_corrida(tmp_path):
    async def body(session):
        for arguments, fragment in (
            ({"instance": "ft06", "n": 3}, ">= 4"),
            ({"instance": "ft06", "n": 7}, "N par"),
            ({"instance": "ft06", "variant": "AGS-OPU", "mix": "B"}, "mezcla A"),
            ({"instance": "ft06", "mutation_b1": 60, "mutation_b2": 50}, "b1 < b2 < b3"),
            ({"instance": "ft06", "crossover_percent": 101}, "crossover_percent"),
            # Vocabulario del contrato provisional del gateway: se rechaza, no se ignora.
            ({"instance": "ft06", "populationSize": 50}, "populationSize"),
            ({"instance": "no_existe"}, "catálogo"),
        ):
            result = await session.call_tool("kmga_start_run", arguments)
            assert result.isError, arguments
            assert fragment in result.content[0].text, result.content[0].text
        assert not (tmp_path / "jobs").exists()

    anyio.run(_session, tmp_path, body)


@needs_lab
def test_instancia_en_texto_y_cancelacion(tmp_path):
    text = "4 3\n1 5 2 3 3 4\n2 2 1 6 3 1\n3 4 2 2 1 3\n1 2 3 5 2 4\n"  # máquinas numeradas desde 1

    async def body(session):
        started = _payload(await session.call_tool("kmga_start_run", {
            "instance": "mini", "instance_text": text, "n": 4000, "g": 200000, "timeout": 300}))
        handle = started["run_handle"]

        # El laboratorio ejecuta una corrida a la vez.
        busy = await session.call_tool("kmga_start_run", {"instance": "ft06", "n": 20, "g": 30})
        assert busy.isError and "una a la vez" in busy.content[0].text

        cancelled = _payload(await session.call_tool("kmga_cancel_run", {"run_handle": handle}))
        assert cancelled["status"] in ("CANCELLING", "CANCELLED")
        status = await _wait_finished(session, handle, limit=60)
        assert status["status"] == "CANCELLED"
        result = _payload(await session.call_tool("kmga_get_run_result", {"run_handle": handle}))
        assert result["available"] is False

        started = _payload(await session.call_tool("kmga_start_run", {
            "instance": "mini", "instance_text": text, "n": 10, "g": 10}))
        await _wait_finished(session, started["run_handle"])
        result = _payload(await session.call_tool("kmga_get_run_result", {
            "run_handle": started["run_handle"], "include_schedule": True}))
        assert result["status"] == "OK" and result["reference"] is None
        # La numeración de máquinas del archivo (desde 1) se conserva en la respuesta.
        assert {op["machine"] for op in result["schedule"]["operations"]} == {1, 2, 3}

    anyio.run(_session, tmp_path, body)
