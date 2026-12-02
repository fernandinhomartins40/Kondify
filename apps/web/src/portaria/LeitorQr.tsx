import { useEffect, useRef, useState } from 'react';
import { EH_APP } from '../nativo/plataforma';
import { Aviso, Botao } from '../ui';
import s from './portaria.module.css';

interface Detector {
  detect(fonte: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (opcoes: { formats: string[] }) => Detector;
  }
}

const INTERVALO_MS = 250;

/**
 * Lê o QR do convite. No app nativo, pelo leitor do sistema (plugin @capacitor/barcode-scanner,
 * D52); no navegador, pelo BarcodeDetector (hoje, Chrome no Android e no Mac).
 * shortcut: Safari, Firefox e Chrome no Windows não têm BarcodeDetector e ficam com o código
 * digitado ou a lista de esperados; trocar por um leitor JS se a portaria usar esses navegadores.
 */
export function LeitorQr({ aoLer }: { aoLer: (codigo: string) => void }) {
  return EH_APP ? <LeitorNativo aoLer={aoLer} /> : <LeitorNavegador aoLer={aoLer} />;
}

function ErroCamera() {
  return (
    <Aviso tipo="alerta">
      <p>Não foi possível usar a câmera. Confira a permissão ou digite o código.</p>
    </Aviso>
  );
}

function LeitorNativo({ aoLer }: { aoLer: (codigo: string) => void }) {
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState(false);
  const ler = async () => {
    setErro(false);
    setLendo(true);
    try {
      const lido = await (await import('../nativo/nativo')).lerQrNativo();
      if (lido) aoLer(lido);
    } catch {
      setErro(true);
    } finally {
      setLendo(false);
    }
  };
  return (
    <>
      {erro ? <ErroCamera /> : null}
      <Botao onClick={() => void ler()} carregando={lendo}>
        Ler QR com a câmera
      </Botao>
    </>
  );
}

function LeitorNavegador({ aoLer }: { aoLer: (codigo: string) => void }) {
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const ouvinte = useRef(aoLer);
  ouvinte.current = aoLer;
  const Leitor = window.BarcodeDetector;
  const disponivel = !!Leitor && !!navigator.mediaDevices?.getUserMedia;

  useEffect(() => {
    if (!lendo || !Leitor) return;
    let ativo = true;
    let camera: MediaStream | undefined;
    const desligar = () => {
      ativo = false;
      for (const t of camera?.getTracks() ?? []) t.stop();
    };
    async function ler(Classe: NonNullable<typeof Leitor>) {
      const detector = new Classe({ formats: ['qr_code'] });
      camera = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      // A pessoa pode ter cancelado enquanto o navegador pedia a permissão.
      if (!ativo || !video.current) return desligar();
      video.current.srcObject = camera;
      await video.current.play();
      while (ativo) {
        const [qr] = await detector.detect(video.current);
        if (!ativo) return;
        if (qr?.rawValue) {
          desligar();
          setLendo(false);
          return ouvinte.current(qr.rawValue.trim());
        }
        await new Promise((r) => setTimeout(r, INTERVALO_MS));
      }
    }
    ler(Leitor).catch(() => {
      if (!ativo) return;
      desligar();
      setLendo(false);
      setErro(true);
    });
    return desligar;
  }, [lendo, Leitor]);

  if (!disponivel)
    return (
      <p>
        Este aparelho não lê QR pelo Kondify. Digite ou cole o código, ou use a lista de esperados.
      </p>
    );
  return (
    <>
      {erro ? <ErroCamera /> : null}
      {lendo ? (
        <>
          <p role="status">Aponte a câmera para o QR do convite.</p>
          <video ref={video} className={s.video} muted playsInline aria-label="Imagem da câmera" />
          <Botao variante="secundario" onClick={() => setLendo(false)}>
            Fechar a câmera
          </Botao>
        </>
      ) : (
        <Botao
          onClick={() => {
            setErro(false);
            setLendo(true);
          }}
        >
          Ler QR com a câmera
        </Botao>
      )}
    </>
  );
}
