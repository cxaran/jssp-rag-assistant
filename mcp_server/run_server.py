"""Lanzador del servidor MCP de KM-GA; funciona desde cualquier directorio.

Uso:  py -3.11 mcp_server/run_server.py [--transport streamable-http] [--lab-root RUTA]
"""
from pathlib import Path
import sys

if sys.version_info < (3, 11):
    raise SystemExit("El servidor MCP de KM-GA requiere Python 3.11 o posterior, igual que el laboratorio.")

sys.path.insert(0, str(Path(__file__).resolve().parent))
from kmga_mcp.server import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
