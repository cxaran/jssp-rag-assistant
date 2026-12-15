"""Recuperación de conocimiento para preparar corridas (RAG de entrada).

Indexa los documentos Markdown de ``data/knowledge`` por sección y los ordena
con BM25. Cada fragmento conserva el archivo y el encabezado de donde salió,
para que la respuesta pueda citar su fuente.

La búsqueda es léxica: no requiere modelos ni dependencias adicionales y basta
para un corpus de este tamaño. Si el corpus crece, se puede sustituir el
ordenamiento por uno con *embeddings* sin cambiar la herramienta.
"""
from __future__ import annotations

from collections import Counter
import math
from pathlib import Path
import re
import unicodedata

MAX_FRAGMENT_CHARS = 1600
_K1, _B = 1.5, 0.75
_WORD = re.compile(r"[a-z0-9_]+")
_HEADING = re.compile(r"^(#{1,3})\s+(.*\S)\s*$")
_STOPWORDS = frozenset("""
a al algo ante como con cual cuales cuando de del desde donde el ella ellas ellos en entre es esa ese eso esta
este esto fue ha hay la las le les lo los mas me mi muy no nos o para pero por que se sea ser si sin sobre son su
sus tambien te tiene un una uno unos unas y ya
""".split())


def tokenize(text: str) -> list[str]:
    folded = unicodedata.normalize("NFKD", text.lower())
    folded = "".join(char for char in folded if not unicodedata.combining(char))
    return [_singular(word) for word in _WORD.findall(folded) if word not in _STOPWORDS and len(word) > 1]


def _singular(word: str) -> str:
    """Reducción mínima de plurales, para que «variantes» encuentre «variante»."""
    if len(word) > 5 and word.endswith("es") and word[-3] not in "aeiou":
        return word[:-2]
    if len(word) > 4 and word.endswith("s"):
        return word[:-1]
    return word


class KnowledgeBase:
    def __init__(self, directory: Path):
        self.directory = Path(directory)
        self.signature: tuple = ()
        self.fragments: list[dict] = []
        self.document_frequency: Counter = Counter()
        self.average_length = 0.0
        self.refresh()

    def _files(self) -> list[Path]:
        if not self.directory.is_dir():
            return []
        return sorted(path for path in self.directory.rglob("*.md") if path.name.lower() != "readme.md")

    def refresh(self) -> None:
        """Vuelve a indexar si algún documento cambió; así se pueden agregar sin reiniciar el servidor."""
        files = self._files()
        signature = tuple((str(path), path.stat().st_mtime_ns, path.stat().st_size) for path in files)
        if signature == self.signature:
            return
        fragments = []
        for path in files:
            fragments.extend(self._split(path))
        self.fragments = fragments
        self.document_frequency = Counter(term for item in fragments for term in set(item["tokens"]))
        self.average_length = (sum(len(item["tokens"]) for item in fragments) / len(fragments)) if fragments else 0.0
        self.signature = signature

    def _split(self, path: Path) -> list[dict]:
        relative = path.relative_to(self.directory).as_posix()
        document, heading, lines, fragments = path.stem, None, [], []

        def flush():
            text = "\n".join(lines).strip()
            if text:
                title = heading or document
                fragments.append({
                    "source": relative, "document": document, "section": title,
                    "text": text[:MAX_FRAGMENT_CHARS],
                    # El título pesa doble: una consulta suele nombrar el tema de la sección.
                    "tokens": tokenize(f"{document} {title} {title} {text}"),
                })
            lines.clear()

        for line in path.read_text(encoding="utf-8-sig").splitlines():
            match = _HEADING.match(line)
            if match and match.group(1) == "#":
                document = match.group(2)
            elif match:
                flush()
                heading = match.group(2)
            else:
                lines.append(line)
        flush()
        return fragments

    def search(self, query: str, limit: int = 4) -> dict:
        if not isinstance(query, str) or not query.strip():
            raise ValueError("Indica qué quieres consultar")
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 10:
            raise ValueError("limit debe estar entre 1 y 10")
        self.refresh()
        terms = tokenize(query)
        total = len(self.fragments)
        scored = []
        for item in self.fragments:
            counts, length, score = Counter(item["tokens"]), len(item["tokens"]), 0.0
            for term in set(terms):
                frequency = counts.get(term, 0)
                if not frequency:
                    continue
                inverse = math.log(1 + (total - self.document_frequency[term] + 0.5)
                                   / (self.document_frequency[term] + 0.5))
                score += inverse * frequency * (_K1 + 1) / (
                    frequency + _K1 * (1 - _B + _B * length / (self.average_length or 1)))
            if score > 0:
                scored.append((score, item))
        scored.sort(key=lambda pair: -pair[0])
        return {
            "indexed_documents": len({item["source"] for item in self.fragments}),
            "indexed_fragments": total,
            "matched": len(scored),
            "fragments": [{"source": f"data/knowledge/{item['source']}", "document": item["document"],
                           "section": item["section"], "score": round(score, 3), "text": item["text"]}
                          for score, item in scored[:limit]],
        }
