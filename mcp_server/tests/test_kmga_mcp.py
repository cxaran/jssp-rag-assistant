"""Pruebas del servidor MCP de KM-GA.

Las de integración lanzan una corrida real y corta del laboratorio a través del
protocolo MCP (transporte stdio), igual que lo hará el gateway. Se omiten si no
hay laboratorio configurado.

    py -3.11 -m pytest mcp_server/tests -q
"""
from __future__ import annotations

import json
from pathlib import Path
import sys
import time

import anyio
import pytest

SERVER_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER_ROOT))

from kmga_mcp.catalog import Catalog, reference_values  # noqa: E402
from kmga_mcp.settings import SettingsError, resolve  # noqa: E402

CATALOG_DIR = SERVER_ROOT.parent / "data" / "instances" / "classical"


def test_catalogo_resuelve_nombre_ruta_y_archivo():
    catalog = Catalog(CATALOG_DIR)
    assert len(catalog) == 242
    for reference in ("ft06", "FT06", "ft/ft06.txt", "ft06.txt"):
        entry = catalog.find(reference)
        assert entry["name"] == "ft06"
        assert entry["path"].name == "ft06.txt"
        assert entry["reference"] == {"kind": "optimum", "value": 55, "source": "classical.json"}


def test_catalogo_rechaza_rutas_fuera_del_catalogo():
    catalog = Catalog(CATALOG_DIR)
    for reference in ("../../../README.md", "C:/Windows/win.ini", "no_existe", ""):
        with pytest.raises(ValueError):
            catalog.find(reference)


def test_referencia_de_instancia_abierta_usa_la_cota_superior():
    reference = reference_values({"optimum": None, "bounds": {"upper": 1594, "lower": 1541}})
    assert reference == {"kind": "best_known_upper_bound", "value": 1594, "lower_bound": 1541,
                         "source": "classical.json"}


def test_configuracion_exige_un_laboratorio_valido(tmp_path):
    with pytest.raises(SettingsError):
        resolve(lab_root=tmp_path)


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
        assert tools == {"kmga_start_run", "kmga_get_run_status", "kmga_get_run_result", "kmga_cancel_run"}

        started = _payload(await session.call_tool("kmga_start_run", {
            "instance": "ft06", "variant": "AGS-OPU-KM", "mix": "D", "n": 20, "g": 30, "seed": 7}))
        handle = started["run_handle"]
        assert started["instance"] == "ft06" and not started["finished"]

        status = await _wait_finished(session, handle)
        assert status["status"] == "OK", status

        result = _payload(await session.call_tool("kmga_get_run_result", {
            "run_handle": handle, "include_schedule": True, "job_id": 2}))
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
        assert len(by_step) == 6 and {op["job_id"] for op in by_step} == {2}
        assert [op["step"] for op in by_step] == [1, 2, 3, 4, 5, 6]
        # Ruta del trabajo 2 en ft06: máquinas 1 2 4 5 0 3 con duraciones 8 5 10 10 10 4.
        assert [op["machine"] for op in by_step] == [1, 2, 4, 5, 0, 3]
        assert [op["end"] - op["start"] for op in by_step] == [8, 5, 10, 10, 10, 4]
        assert all(a["end"] <= b["start"] for a, b in zip(by_step, by_step[1:]))
        assert result["job_completion_times"]["2"] == by_step[-1]["end"]
        return handle

    handle = anyio.run(_session, tmp_path, body)

    # Tras reiniciar el servidor, el resultado se recupera desde disco.
    async def after_restart(session):
        result = _payload(await session.call_tool("kmga_get_run_result", {"run_handle": handle}))
        assert result["available"] and result["status"] == "OK"
        unknown = await session.call_tool("kmga_get_run_status", {"run_handle": "0" * 32})
        assert unknown.isError

    anyio.run(_session, tmp_path, after_restart)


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
