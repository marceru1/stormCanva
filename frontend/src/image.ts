// Mede uma imagem no navegador para o cartão nascer no tamanho natural.
// Fica fora do geometry.ts porque depende do DOM (o geometry é puro e testado).

export const FALLBACK_IMAGE_SIZE = { w: 260, h: 200 };

/**
 * Resolve com width/height naturais da imagem. Nunca rejeita: em erro ou
 * demora (imagem quebrada, arquivo estranho) devolve um tamanho padrão.
 */
export function measureImage(src: string, timeoutMs = 4000): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(FALLBACK_IMAGE_SIZE);
      return;
    }
    let done = false;
    const finish = (size: { w: number; h: number }) => {
      if (done) return;
      done = true;
      resolve(size.w > 0 && size.h > 0 ? size : FALLBACK_IMAGE_SIZE);
    };
    const img = new Image();
    img.onload = () => finish({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => finish(FALLBACK_IMAGE_SIZE);
    img.src = src;
    window.setTimeout(() => finish(FALLBACK_IMAGE_SIZE), timeoutMs);
  });
}
