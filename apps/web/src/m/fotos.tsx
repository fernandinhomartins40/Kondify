/** Escolha e envio de fotos (ocorrências e encomendas). */
import { useId, useRef } from 'react';
import { enviarArquivo } from '../gestao/financeiro/arquivos';
import { erroNoCampo } from '../gestao/comunicados/comum';
import { EH_APP } from '../nativo/plataforma';
import campo from '../ui/Campo.module.css';

const LADO_MAXIMO = 1600;

/**
 * Diminui a foto do celular, que costuma passar dos 5 MB aceitos pela API. Também tira os
 * metadados (como o local). Se o navegador não conseguir, envia a original e a API decide.
 */
export async function reduzirFoto(foto: File): Promise<File> {
  try {
    const imagem = await createImageBitmap(foto, { imageOrientation: 'from-image' });
    const escala = Math.min(1, LADO_MAXIMO / Math.max(imagem.width, imagem.height));
    const tela = document.createElement('canvas');
    tela.width = Math.round(imagem.width * escala);
    tela.height = Math.round(imagem.height * escala);
    tela.getContext('2d')!.drawImage(imagem, 0, 0, tela.width, tela.height);
    imagem.close();
    const blob = await new Promise<Blob | null>((r) => tela.toBlob(r, 'image/jpeg', 0.8));
    return blob ? new File([blob], 'foto.jpg', { type: 'image/jpeg' }) : foto;
  } catch {
    return foto;
  }
}

/** Envia as fotos e devolve os ids. Tentar de novo não reenvia a que já foi. */
export function useEnviarFotos(campoDoErro: string, maximo: number) {
  const enviadas = useRef(new Map<File, string>());
  return async (fotos: File[]): Promise<string[]> => {
    if (fotos.length > maximo)
      throw erroNoCampo(campoDoErro, `Envie até ${maximo} ${maximo === 1 ? 'foto' : 'fotos'}.`);
    const ids: string[] = [];
    for (const f of fotos) {
      const id = enviadas.current.get(f) ?? (await enviarArquivo(await reduzirFoto(f)));
      enviadas.current.set(f, id);
      ids.push(id);
    }
    return ids;
  };
}

export function CampoFotos({
  rotulo,
  varias = false,
  camera = false,
  erro,
  onFotos,
}: {
  rotulo: string;
  varias?: boolean;
  /** Abre direto a câmera de trás. */
  camera?: boolean;
  erro?: string;
  onFotos: (fotos: File[]) => void;
}) {
  const id = useId();
  return (
    <div className={campo.campo}>
      <label htmlFor={id} className={campo.rotulo}>
        {rotulo} (opcional)
      </label>
      {/* Não controlado: o navegador não deixa definir o valor de um campo de arquivo. */}
      <input
        id={id}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple={varias}
        // O app nativo ainda não declara o uso da câmera.
        capture={camera && !EH_APP ? 'environment' : undefined}
        aria-invalid={erro ? true : undefined}
        aria-describedby={erro ? `${id}-erro` : undefined}
        onChange={(e) => onFotos([...(e.target.files ?? [])])}
      />
      {erro ? (
        <p id={`${id}-erro`} className={campo.erro} role="alert">
          {erro}
        </p>
      ) : null}
    </div>
  );
}
