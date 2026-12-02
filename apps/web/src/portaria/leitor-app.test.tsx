/** Portaria no app nativo: o QR é lido pelo plugin do sistema, e o código digitado continua. */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { abrir, clicar, id, pagina } from '../m/ajudaTeste';
import type * as Plataforma from '../nativo/plataforma';

vi.mock('../nativo/plataforma', async (original) => ({
  ...(await original<typeof Plataforma>()),
  EH_APP: true,
}));
const lerQrNativo = vi.fn<() => Promise<string | null>>();
vi.mock('../nativo/nativo', () => ({ lerQrNativo: () => lerQrNativo() }));

const VALIDAR = 'POST /api/visitantes/validar';
const visitante = {
  id: id(4),
  unidadeId: id(2),
  unidadeRotulo: 'Bloco A · 101',
  nome: 'Rui',
  tipo: 'visitante',
  status: 'dentro',
  validoDe: '2026-12-01T12:00:00.000Z',
  validoAte: '2026-12-01T12:00:00.000Z',
  entradaEm: null,
  saidaEm: null,
};
const abrirVisitantes = () =>
  abrir(
    '/portaria/visitantes',
    { 'GET /api/visitantes': pagina(), [VALIDAR]: { corpo: visitante } },
    'porteiro',
  );

describe('leitor de QR no app', () => {
  it('lê pelo plugin e valida o código lido', async () => {
    lerQrNativo.mockResolvedValueOnce('codigo-123');
    const { corpos } = abrirVisitantes();
    await clicar('Ler QR com a câmera');
    expect(await screen.findByText('Entrada registrada')).toBeInTheDocument();
    expect(corpos(VALIDAR)).toEqual([{ codigo: 'codigo-123' }]);
  });

  it('cancelar não valida nada; câmera negada avisa e mantém o código digitado', async () => {
    lerQrNativo.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('negada'));
    const { corpos } = abrirVisitantes();
    await clicar('Ler QR com a câmera');
    await clicar('Ler QR com a câmera');
    expect(await screen.findByText(/Não foi possível usar a câmera/)).toBeInTheDocument();
    expect(corpos(VALIDAR)).toEqual([]);
    expect(screen.getByLabelText('Código do convite')).toBeInTheDocument();
  });
});
