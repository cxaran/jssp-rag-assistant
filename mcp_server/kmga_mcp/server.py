"""Herramientas MCP para ejecutar KM-GA y consultar sus corridas.

Las corridas pueden durar minutos, así que ninguna herramienta espera a que
terminen: una inicia, otra informa el avance, otra entrega el resultado y otra
cancela. Los parámetros llevan los mismos nombres que la clase ``Config`` del
laboratorio; no hay un segundo vocabulario que mantener alineado.
"""
from __future__ import annotations

import argparse
import atexit
import time
import logging
import sys
from typing import Annotated, Any, Literal

import anyio
from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.fastmcp.tools import Tool
from mcp.types import ToolAnnotations
from pydantic import Field

from . import __version__
from .runs import MAX_SCHEDULE_OPERATIONS, RunManager
from .store import ORDERINGS
from .settings import SettingsError, resolve

INSTRUCTIONS = (
    "Servidor del optimizador KM-GA para el Job Shop Scheduling Problem. "
    "Flujo: kmga_start_run inicia una corrida y devuelve run_handle; kmga_get_run_status con wait_seconds espera "
    "a que termine; cuando finished es true, kmga_get_run_result entrega el makespan, las brechas y, si se pide, "
    "el horario. Solo se ejecuta una corrida a la vez. "
    "Cada corrida terminada queda registrada: kmga_search_runs las filtra y ordena, y kmga_compare_runs las "
    "compara. kmga_search_knowledge recupera definiciones de parámetros e indicadores con su fuente. "
    "Nunca inventes resultados: cita los valores devueltos y el run_handle de la corrida que los respalda."
)

Percent = Annotated[int | None, Field(ge=0, le=100)]
# Menor que la espera por omisión de una llamada MCP en el cliente (60 s).
MAX_WAIT_SECONDS = 45


def plain_schema(schema: dict) -> dict:
    """Reduce el esquema al subconjunto de JSON Schema que aceptan los proveedores de LLM.

    Pydantic describe cada parámetro opcional como ``anyOf: [tipo, null]`` con
    ``default: null``; aquí queda solo el tipo. Omitir el parámetro sigue
    significando «usar el valor por omisión del laboratorio».
    """
    properties = {}
    for name, spec in schema.get("properties", {}).items():
        spec = {key: value for key, value in spec.items() if key != "title"}
        options = [option for option in spec.pop("anyOf", []) if option.get("type") != "null"]
        if len(options) == 1:
            spec = {**options[0], **spec}
        elif options:
            spec["anyOf"] = options
        if spec.get("default") is None:
            spec.pop("default", None)
        properties[name] = spec
    # Un parámetro con otro nombre (por ejemplo populationSize) se rechaza en vez de ignorarse.
    result = {"type": "object", "properties": properties, "additionalProperties": False}
    if schema.get("required"):
        result["required"] = schema["required"]
    return result


class StrictTool(Tool):
    """Herramienta que rechaza los argumentos que no declara.

    El SDK descarta en silencio los argumentos desconocidos. Aquí eso ocultaría
    un error: una corrida pedida con ``populationSize`` se ejecutaría con la
    población por omisión y el resultado parecería responder a la solicitud.
    """

    async def run(self, arguments: dict[str, Any], context=None, convert_result: bool = False) -> Any:
        known = self.parameters.get("properties", {})
        unknown = sorted(set(arguments) - set(known))
        if unknown:
            raise ToolError(
                f"Parámetros desconocidos en {self.name}: {', '.join(unknown)}. "
                f"Admitidos: {', '.join(known)}"
            )
        return await super().run(arguments, context=context, convert_result=convert_result)


def build_server(manager: RunManager, *, host: str = "127.0.0.1", port: int = 4000) -> FastMCP:
    defaults = manager.default_config()

    def describe_instance(
        instance: Annotated[str | None, Field(description="Nombre de catálogo o nombre del texto enviado.")] = None,
        instance_text: Annotated[str | None, Field(description="Instancia JSSP en el formato de kmga_start_run.")] = None,
    ) -> dict[str, Any]:
        return manager.describe_instance(instance, instance_text)

    def start_run(
        instance: Annotated[str | None, Field(
            description="Nombre de la instancia en el catálogo clásico, por ejemplo ft06, la01, ta01 o dmu01. "
                        "Con instance_text sirve como nombre de la instancia enviada.")] = None,
        instance_text: Annotated[str | None, Field(
            description="Instancia fuera del catálogo, en texto: primera línea 'n m' y una fila por trabajo "
                        "con pares 'máquina tiempo'.")] = None,
        variant: Annotated[Literal["AGS-ORIG", "AGS-ORIG-KM", "AGS-OPU", "AGS-OPU-KM"] | None, Field(
            description="Variante del algoritmo. Las terminadas en -KM inicializan parte de la población "
                        "con grupos de K-Means. Las AGS-ORIG no admiten rutas reentrantes.")] = None,
        mix: Annotated[Literal["A", "B", "C", "D"] | None, Field(
            description="Mezcla de la población inicial. A: toda aleatoria (obligatoria sin -KM). "
                        "B: 70 % P1+SPT. C: 40 % P1+SPT y 40 % P2+SPT. "
                        "D: 20 % de cada una de P1+SPT, P1+LPT, P2+MWR y P2+MOPNR.")] = None,
        n: Annotated[int | None, Field(description="Tamaño de la población: entero par, mínimo 4.")] = None,
        g: Annotated[int | None, Field(description="Número de generaciones, mínimo 1.")] = None,
        seed: Annotated[int | None, Field(description="Semilla maestra, entero no negativo.")] = None,
        replica: Annotated[int | None, Field(
            description="Índice de réplica; con la misma semilla maestra da una corrida independiente.")] = None,
        cutoff: Annotated[float | None, Field(
            description="Corte de evaluación en segundos: instante en que se registra el mejor horario "
                        "alcanzado hasta entonces.")] = None,
        timeout: Annotated[float | None, Field(
            description="Límite externo en segundos; al superarlo la corrida se detiene.")] = None,
        stop_at_cutoff: Annotated[bool | None, Field(
            description="Si es true, la corrida se detiene al llegar al corte en vez de completar g.")] = None,
        backend: Annotated[Literal["cpu", "auto", "gpu"] | None, Field(
            description="Dónde se evalúa la población.")] = None,
        crossover_percent: Annotated[Percent, Field(
            description="Porcentaje de la población que se renueva por cruce, de 0 a 100.")] = None,
        tournament_size: Annotated[int | None, Field(
            description="Participantes en cada torneo de selección, de 1 a n.")] = None,
        elite_count: Annotated[int | None, Field(
            description="Mejores individuos que pasan intactos a la siguiente generación, de 0 a n.")] = None,
        inversion_percent: Annotated[Percent, Field(
            description="Probabilidad (%) de que una mutación sea por inversión.")] = None,
        mutation_p1: Annotated[Percent, Field(
            description="Porcentaje de mutación mientras la generación no supera mutation_b1 % de g.")] = None,
        mutation_p2: Annotated[Percent, Field(
            description="Porcentaje de mutación entre mutation_b1 % y mutation_b2 % de g.")] = None,
        mutation_p3: Annotated[Percent, Field(
            description="Porcentaje de mutación entre mutation_b2 % y mutation_b3 % de g.")] = None,
        mutation_p4: Annotated[Percent, Field(
            description="Porcentaje de mutación después de mutation_b3 % de g.")] = None,
        mutation_b1: Annotated[Percent, Field(
            description="Primera frontera del calendario de mutación, en % de g. Requiere b1 < b2 < b3.")] = None,
        mutation_b2: Annotated[Percent, Field(description="Segunda frontera del calendario de mutación.")] = None,
        mutation_b3: Annotated[Percent, Field(description="Tercera frontera del calendario de mutación.")] = None,
        heuristic_percent: Annotated[int | None, Field(
            ge=-1, le=100,
            description="Porcentaje total de individuos iniciales informados por K-Means y reglas de prioridad. "
                        "-1 conserva las cuotas propias de la mezcla.")] = None,
        init_perturb_percent: Annotated[Percent, Field(
            description="Probabilidad (%) de perturbar cada individuo inicial informado.")] = None,
        init_inversion_percent: Annotated[Percent, Field(
            description="Probabilidad (%) de que esa perturbación inicial sea una inversión.")] = None,
        k: Annotated[int | None, Field(description="Número de grupos de K-Means, mínimo 1.")] = None,
        restarts: Annotated[int | None, Field(description="Reinicios de K-Means, mínimo 1.")] = None,
        km_init: Annotated[Literal["random", "k-means++"] | None, Field(
            description="Inicialización de los centroides de K-Means.")] = None,
    ) -> dict[str, Any]:
        config = {
            "variant": variant, "mix": mix, "n": n, "g": g, "seed": seed, "replica": replica,
            "cutoff": cutoff, "timeout": timeout, "stop_at_cutoff": stop_at_cutoff, "backend": backend,
            "crossover_percent": crossover_percent, "tournament_size": tournament_size,
            "elite_count": elite_count, "inversion_percent": inversion_percent,
            "mutation_p1": mutation_p1, "mutation_p2": mutation_p2, "mutation_p3": mutation_p3,
            "mutation_p4": mutation_p4, "mutation_b1": mutation_b1, "mutation_b2": mutation_b2,
            "mutation_b3": mutation_b3, "heuristic_percent": heuristic_percent,
            "init_perturb_percent": init_perturb_percent, "init_inversion_percent": init_inversion_percent,
            "k": k, "restarts": restarts, "km_init": km_init,
        }
        return manager.start(instance=instance, instance_text=instance_text, config=config)

    async def get_run_status(
        run_handle: Annotated[str, Field(description="Identificador devuelto por kmga_start_run.")],
        wait_seconds: Annotated[int, Field(
            ge=0, le=MAX_WAIT_SECONDS,
            description=f"Segundos que se espera a que la corrida termine antes de responder, de 0 a "
                        f"{MAX_WAIT_SECONDS}. Con 0 responde de inmediato.")] = 0,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + wait_seconds
        while True:
            status = manager.status(run_handle)
            if status["finished"] or time.monotonic() >= deadline:
                return status
            # Espera sin bloquear el servidor: una cancelación puede llegar mientras tanto.
            await anyio.sleep(0.25)

    def get_run_result(
        run_handle: Annotated[str, Field(description="Identificador devuelto por kmga_start_run.")],
        endpoint: Annotated[Literal["final", "cutoff"], Field(
            description="final: mejor horario al terminar. cutoff: mejor horario al llegar al corte.")] = "final",
        include_schedule: Annotated[bool, Field(
            description="Incluir las operaciones del horario (inicio y fin por máquina).")] = False,
        job_id: Annotated[int | None, Field(
            description="Limitar el horario a un trabajo; cuenta desde 1.")] = None,
        machine_start: Annotated[int, Field(
            description="Primera máquina de la página, por posición desde 0.")] = 0,
        machine_limit: Annotated[int, Field(description="Máquinas por página, de 1 a 50.")] = 20,
        max_operations: Annotated[int, Field(
            description="Máximo de operaciones devueltas, de 1 a 2000.")] = MAX_SCHEDULE_OPERATIONS,
        operation_offset: Annotated[int, Field(ge=0,
            description="Desplazamiento dentro de la selección de máquinas y trabajo. Continúa con next_operation_offset.")] = 0,
    ) -> dict[str, Any]:
        return manager.result(run_handle, endpoint=endpoint, include_schedule=include_schedule, job_id=job_id,
                              machine_start=machine_start, machine_limit=machine_limit,
                              max_operations=max_operations, operation_offset=operation_offset)

    def cancel_run(
        run_handle: Annotated[str, Field(description="Identificador devuelto por kmga_start_run.")],
    ) -> dict[str, Any]:
        return manager.cancel(run_handle)

    def search_runs(
        instance: Annotated[str | None, Field(
            description="Nombre de la instancia, por ejemplo ft06. Sin él se buscan corridas de todas.")] = None,
        logical_sha256: Annotated[str | None, Field(pattern="^[A-Fa-f0-9]{64}$",
            description="Identidad canónica devuelta por kmga_describe_instance. Encuentra también alias y cargas equivalentes.")] = None,
        variant: Annotated[Literal["AGS-ORIG", "AGS-ORIG-KM", "AGS-OPU", "AGS-OPU-KM"] | None, Field(
            description="Limitar a una variante del algoritmo.")] = None,
        mix: Annotated[Literal["A", "B", "C", "D"] | None, Field(
            description="Limitar a una mezcla de población inicial.")] = None,
        min_jobs: Annotated[int | None, Field(description="Mínimo de trabajos de la instancia.")] = None,
        max_jobs: Annotated[int | None, Field(description="Máximo de trabajos de la instancia.")] = None,
        min_machines: Annotated[int | None, Field(description="Mínimo de máquinas de la instancia.")] = None,
        max_machines: Annotated[int | None, Field(description="Máximo de máquinas de la instancia.")] = None,
        feasible_only: Annotated[bool, Field(
            description="Devolver solo corridas con horario factible validado.")] = True,
        order_by: Annotated[Literal["makespan", "gap_reference", "seconds", "recent"], Field(
            description="makespan: menor primero. gap_reference: menor brecha contra la referencia del "
                        "catálogo, útil entre instancias distintas. seconds: más rápidas. recent: más "
                        "recientes.")] = "makespan",
        limit: Annotated[int, Field(description="Máximo de corridas devueltas, de 1 a 50.")] = 10,
    ) -> dict[str, Any]:
        return manager.store.search(
            instance=instance, logical_sha256=logical_sha256, variant=variant, mix=mix, min_jobs=min_jobs, max_jobs=max_jobs,
            min_machines=min_machines, max_machines=max_machines, feasible_only=feasible_only,
            order_by=order_by, limit=limit)

    def compare_runs(
        run_handles: Annotated[list[str], Field(
            description="Entre 2 y 6 identificadores de corridas terminadas. La primera es la base de "
                        "la comparación.")],
    ) -> dict[str, Any]:
        return manager.store.compare(run_handles)

    def search_knowledge(
        query: Annotated[str, Field(
            description="Pregunta o términos a buscar, por ejemplo 'qué significa la mezcla D' o "
                        "'brecha contra LB1'.")],
        limit: Annotated[int, Field(description="Máximo de fragmentos devueltos, de 1 a 10.")] = 4,
    ) -> dict[str, Any]:
        return manager.knowledge.search(query, limit)

    assert set(ORDERINGS) == {"makespan", "gap_reference", "seconds", "recent"}
    shown = ("variant", "mix", "n", "g", "seed", "cutoff", "timeout", "backend", "crossover_percent",
             "tournament_size", "elite_count")
    tools = [
        StrictTool.from_function(
            describe_instance, name="kmga_describe_instance",
            description="Describe una instancia con el lector del optimizador y obtiene su identidad lógica sin iniciar una corrida.",
            annotations=ToolAnnotations(readOnlyHint=True)),
        StrictTool.from_function(
            start_run, name="kmga_start_run",
            description=(
                "Inicia una corrida del algoritmo genético KM-GA sobre una instancia JSSP y devuelve de "
                "inmediato su run_handle; la corrida continúa en segundo plano. Los parámetros omitidos toman "
                "el valor por omisión del laboratorio: "
                + ", ".join(f"{name}={defaults[name]}" for name in shown) + "."
            )),
        StrictTool.from_function(
            get_run_status, name="kmga_get_run_status",
            description="Informa el estado de una corrida: generación alcanzada, mejor makespan hasta el "
                        "momento y si ya terminó (finished). Con wait_seconds espera a que termine, lo que "
                        "evita consultar varias veces.",
            annotations=ToolAnnotations(readOnlyHint=True)),
        StrictTool.from_function(
            get_run_result, name="kmga_get_run_result",
            description=(
                "Entrega el resultado validado de una corrida terminada: makespan final y al corte, brecha "
                "contra la cota LB1 y contra el valor de referencia del catálogo, instante de terminación de "
                "cada trabajo, operaciones que terminan en el makespan, historial de convergencia resumido "
                "y archivos generados. Con include_schedule "
                "devuelve además una página del horario por operación."
            ),
            annotations=ToolAnnotations(readOnlyHint=True)),
        StrictTool.from_function(
            cancel_run, name="kmga_cancel_run",
            description="Cancela una corrida en curso. Conserva el avance parcial en disco, pero no produce "
                        "un resultado validado.",
            annotations=ToolAnnotations(destructiveHint=True, idempotentHint=True)),
        StrictTool.from_function(
            search_runs, name="kmga_search_runs",
            description=(
                "Consulta la base de soluciones: filtra las corridas terminadas por instancia, variante, mezcla "
                "o tamaño y las ordena por su valor numérico. Cada corrida incluye su configuración principal, "
                "makespan, brechas, tiempo, run_handle y carpeta de archivos, para citarla como evidencia."
            ),
            annotations=ToolAnnotations(readOnlyHint=True)),
        StrictTool.from_function(
            compare_runs, name="kmga_compare_runs",
            description=(
                "Compara corridas registradas: diferencias de makespan y tiempo contra la primera, parámetros "
                "que difieren y advertencias cuando no son comparables (otra instancia, otra versión de los "
                "datos, otro presupuesto o un horario no factible)."
            ),
            annotations=ToolAnnotations(readOnlyHint=True)),
        StrictTool.from_function(
            search_knowledge, name="kmga_search_knowledge",
            description=(
                "Recupera de la base de conocimiento los fragmentos más pertinentes sobre parámetros de KM-GA, "
                "variantes, mezclas, indicadores e instancias. Cada fragmento indica el archivo y la sección "
                "de donde proviene."
            ),
            annotations=ToolAnnotations(readOnlyHint=True)),
    ]
    for tool in tools:
        tool.parameters = plain_schema(tool.parameters)
    return FastMCP("kmga", instructions=INSTRUCTIONS, host=host, port=port, tools=tools)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="kmga-mcp", description="Servidor MCP del laboratorio KM-GA")
    parser.add_argument("--lab-root", help="Carpeta del laboratorio (contiene python/ags_lab y build/)")
    parser.add_argument("--runs-dir", help="Carpeta donde se guardan las corridas (por omisión data/runs)")
    parser.add_argument("--catalog-dir", help="Carpeta con classical.json y las instancias")
    parser.add_argument("--knowledge-dir", help="Carpeta con los documentos de conocimiento (data/knowledge)")
    parser.add_argument("--executable", help="Ejecutable nativo; por omisión el de build/ según el backend")
    parser.add_argument("--transport", choices=("stdio", "streamable-http"), default="stdio")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4000)
    parser.add_argument("--version", action="version", version=__version__)
    args = parser.parse_args(argv)

    # En stdio la salida estándar es el canal del protocolo: los avisos van a stderr.
    logging.basicConfig(level=logging.INFO, stream=sys.stderr, format="[kmga-mcp] %(levelname)s %(message)s")
    try:
        settings = resolve(lab_root=args.lab_root, runs_dir=args.runs_dir,
                           catalog_dir=args.catalog_dir, knowledge_dir=args.knowledge_dir,
                           executable=args.executable)
        manager = RunManager(settings)
    except (SettingsError, ImportError) as error:
        logging.error("%s", error)
        return 2
    atexit.register(manager.close)
    logging.info("Laboratorio %s en %s", manager.lab.version, settings.lab_root)
    logging.info("Catálogo: %d instancias · corridas en %s", len(manager.catalog), settings.runs_dir)
    logging.info("Base de soluciones: %d corridas · conocimiento: %d fragmentos",
                 manager.store.count(), len(manager.knowledge.fragments))
    build_server(manager, host=args.host, port=args.port).run(transport=args.transport)
    return 0
