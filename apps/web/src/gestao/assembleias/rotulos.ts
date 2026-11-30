/** Textos e datas das telas de assembleia. */
import { FUSO } from '@kondify/shared';
import type { RespostaDe } from '../../api/tipos';

export type Assembleia = RespostaDe<'assembleiaObter'>;
export type Item = Assembleia['itens'][number];

export const ROTULO_STATUS: Record<Assembleia['status'], string> = {
  rascunho: 'Rascunho',
  convocada: 'Convocada',
  aberta: 'Aberta',
  em_votacao: 'Em votação',
  encerrada: 'Encerrada',
  ata_em_redacao: 'Ata em redação',
  ata_em_assinatura: 'Ata em assinatura',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
};
export const ROTULO_TIPO: Record<Assembleia['tipo'], string> = {
  AGO: 'Assembleia geral ordinária (AGO)',
  AGE: 'Assembleia geral extraordinária (AGE)',
};
export const ROTULO_MODALIDADE: Record<Assembleia['modalidade'], string> = {
  virtual: 'Virtual',
  hibrida: 'Híbrida',
  presencial: 'Presencial, com votação no app',
};
export const ROTULO_QUORUM: Record<Item['quorum'], string> = {
  maioria_simples: 'Maioria simples dos votos',
  maioria_absoluta: 'Maioria absoluta do condomínio',
  dois_tercos: '2/3 do condomínio',
  unanimidade: 'Unanimidade do condomínio',
  personalizado: 'Personalizado',
};
export const ROTULO_ITEM: Record<Item['status'], string> = {
  pendente: 'Ainda não aberto',
  aberto: 'Votação aberta',
  encerrado: 'Votação encerrada',
};

const OPCOES: Record<string, string> = { sim: 'Sim', nao: 'Não', abstencao: 'Abstenção' };
export const rotuloOpcao = (o: string) => OPCOES[o] ?? o;
export const formatarPeso = (p: string) => p.replace('.', ',');

/** Só para texto: quem apura é o servidor. */
export function decisao(item: Item): string {
  const r = item.resultado;
  if (!r) return '';
  if (item.opcoes.includes('sim') && item.opcoes.includes('nao') && item.opcoes.length === 3)
    return r.aprovado ? 'Aprovado' : 'Não aprovado';
  if (!r.aprovado) return 'Nenhuma opção atingiu o quórum';
  // Pesos com 6 casas: a mais votada é a de maior valor, e empate não é aprovado.
  const [eleita] = r.porOpcao
    .filter((o) => o.opcao !== 'abstencao')
    .sort((a, b) => b.peso.padStart(20, '0').localeCompare(a.peso.padStart(20, '0')));
  return `Opção escolhida: ${rotuloOpcao(eleita!.opcao)}`;
}

/** "66,67" → 6667 pontos-base, sem float. Devolve null se for inválido. */
export function lerPercentual(texto: string): number | null {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(texto.trim().replace(/\s*%$/, ''));
  if (!m) return null;
  const pb = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return pb >= 1 && pb <= 10_000 ? pb : null;
}

/**
 * Campo `datetime-local` (horário de São Paulo) → ISO.
 * shortcut: deslocamento fixo de -03:00, rever se o horário de verão voltar.
 */
export const paraIso = (local: string) => (local ? `${local}:00-03:00` : undefined);

const LOCAL = new Intl.DateTimeFormat('sv-SE', {
  timeZone: FUSO,
  dateStyle: 'short',
  timeStyle: 'short',
});
export const paraCampo = (iso: string | null) =>
  iso ? LOCAL.format(new Date(iso)).replace(' ', 'T') : '';
