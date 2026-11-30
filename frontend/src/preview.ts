// Contrato e utilidades do preview de link. Funções puras (testadas em
// preview.test.ts); nada aqui toca a rede ou o DOM.

/** Mesma forma de `LinkPreview` no Go (linkpreview.go), com json em minúsculas. */
export type LinkPreview = {
  url: string;
  title: string;
  description: string;
  image: string;
  favicon: string;
  fetchedAt: string;
};

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * Lê `content.preview` com tolerância: o conteúdo do elemento é opaco e pode
 * vir de um arquivo antigo/importado. Devolve null quando não há preview útil.
 */
export function linkPreviewOf(content: Record<string, unknown> | null | undefined): LinkPreview | null {
  const raw = content?.preview;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const preview: LinkPreview = {
    url: text(source.url),
    title: text(source.title),
    description: text(source.description),
    image: text(source.image),
    favicon: text(source.favicon),
    fetchedAt: text(source.fetchedAt),
  };
  if (!preview.title && !preview.description && !preview.image) return null;
  return preview;
}

/** Host do preview (ou da URL do cartão, como reserva). */
export function previewHost(preview: LinkPreview, fallbackUrl: string): string {
  for (const candidate of [preview.url, fallbackUrl]) {
    try {
      const host = new URL(candidate).host;
      if (host) return host;
    } catch {
      // tenta o próximo
    }
  }
  return fallbackUrl;
}

/** Junta caminhos "media/…" com o mediaBase desta execução (porta aleatória). */
export function resolveMediaUrl(url: string, base?: string): string {
  if (url.startsWith('media/') && base) return base + url.slice('media/'.length);
  return url;
}

export function previewImageSrc(preview: LinkPreview, mediaBase?: string): string {
  return preview.image ? resolveMediaUrl(preview.image, mediaBase) : '';
}

export function previewFaviconSrc(preview: LinkPreview, mediaBase?: string): string {
  return preview.favicon ? resolveMediaUrl(preview.favicon, mediaBase) : '';
}
