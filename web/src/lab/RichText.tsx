import { lazy, Suspense } from 'react';

// Cargar Markdown y KaTeX solo al abrir una fuente o una respuesta de texto.
const Markdown = lazy(() => import('./Markdown').then((module) => ({ default: module.Markdown })));

export function RichText({ text }: { text: string }) {
  return (
    <Suspense fallback={<div className="txt">{text}</div>}>
      <Markdown content={text} />
    </Suspense>
  );
}
