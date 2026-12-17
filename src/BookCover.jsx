import { coverFallback, coverSrc } from './lib.js';

/**
 * Capa em formato de livro físico, limpa e reta:
 * capa frontal plana, lombada fina à esquerda, bloco de páginas
 * reto à direita e sombra suave. Sem laterais abauladas/warp.
 * O espaço da profundidade já está reservado no aspect-ratio,
 * então nada desloca o layout durante o carregamento.
 */
export function BookCover({ book, alt = '', className = '', loading = 'lazy' }) {
  return (
    <span className={`book3d ${className}`.trim()}>
      <span className="book3d-pages" aria-hidden="true" />
      <img
        draggable={false}
        width="800"
        height="1280"
        loading={loading}
        decoding="async"
        className="book3d-cover"
        src={coverSrc(book)}
        onError={coverFallback}
        alt={alt}
      />
      <span className="book3d-spine" aria-hidden="true" />
      <span className="book3d-sheen" aria-hidden="true" />
    </span>
  );
}
