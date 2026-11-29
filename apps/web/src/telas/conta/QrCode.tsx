import { encode } from 'uqr';
import { useMemo } from 'react';

/**
 * QR code gerado no próprio aparelho (D30: `uqr`, sem rede e sem CDN). O segredo do TOTP
 * nunca sai do navegador para um serviço de terceiros. Desenhado como um único `path` SVG
 * (sem estilo inline nem innerHTML, compatível com a CSP 'self').
 */
export function QrCode({ texto, rotulo }: { texto: string; rotulo: string }) {
  const { tamanho, caminho } = useMemo(() => {
    const qr = encode(texto, { ecc: 'M', border: 2 });
    let d = '';
    qr.data.forEach((linha, y) => {
      let x = 0;
      while (x < linha.length) {
        if (!linha[x]) {
          x++;
          continue;
        }
        const inicio = x;
        while (x < linha.length && linha[x]) x++;
        d += `M${inicio} ${y}h${x - inicio}v1h-${x - inicio}z`;
      }
    });
    return { tamanho: qr.size, caminho: d };
  }, [texto]);
  return (
    <svg
      viewBox={`0 0 ${tamanho} ${tamanho}`}
      role="img"
      aria-label={rotulo}
      shapeRendering="crispEdges"
      data-modulos={tamanho}
    >
      <path d={caminho} />
    </svg>
  );
}
