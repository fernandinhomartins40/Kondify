/** Testes puros: TOTP (vetores das RFCs 4226 e 6238), cifra, hashes, senhas e magic bytes. */
import { describe, expect, it } from 'vitest';
import { configTeste } from '../src/app.js';
import {
  cifrar,
  decifrar,
  hashCpf,
  hashToken,
  iguaisSeguro,
  precisaRecifrar,
} from '../src/servicos/cripto.js';
import { conferirSenha, gerarHashSenha, problemaNaSenha } from '../src/servicos/senhas.js';
import {
  base32,
  deBase32,
  gerarCodigoRecuperacao,
  gerarCodigoTotp,
  gerarSegredoTotp,
  hashCodigoRecuperacao,
  hotp,
  passoTotp,
  uriTotp,
  verificarTotp,
} from '../src/servicos/totp.js';
import {
  contentDisposition,
  detectarTipo,
  nomeSeguro,
  TIPOS_ARQUIVO,
  caminhoAbsoluto,
} from '../src/servicos/arquivos.js';
import { ocultarSensiveis } from '../src/servicos/auditoria.js';

const config = configTeste();

describe('HOTP (RFC 4226, apêndice D)', () => {
  it('confere os 10 vetores oficiais', () => {
    const chave = Buffer.from('12345678901234567890');
    const esperados = [
      '755224',
      '287082',
      '359152',
      '969429',
      '338314',
      '254676',
      '287922',
      '162583',
      '399871',
      '520489',
    ];
    esperados.forEach((c, i) => expect(hotp(chave, i)).toBe(c));
  });
});

describe('TOTP (RFC 6238, apêndice B)', () => {
  const chaves = {
    sha1: Buffer.from('12345678901234567890'),
    sha256: Buffer.from('12345678901234567890123456789012'),
    sha512: Buffer.from('1234567890123456789012345678901234567890123456789012345678901234'),
  } as const;
  const vetores: [number, string, string, string][] = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];
  it.each(vetores)('T=%i', (t, s1, s256, s512) => {
    const passo = passoTotp(new Date(t * 1000));
    expect(hotp(chaves.sha1, passo, 8, 'sha1')).toBe(s1);
    expect(hotp(chaves.sha256, passo, 8, 'sha256')).toBe(s256);
    expect(hotp(chaves.sha512, passo, 8, 'sha512')).toBe(s512);
  });

  it('base32 ida e volta e segredo de 160 bits', () => {
    const b = Buffer.from('12345678901234567890');
    expect(base32(b)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(deBase32(base32(b)).equals(b)).toBe(true);
    expect(deBase32(gerarSegredoTotp())).toHaveLength(20);
    expect(() => deBase32('!!')).toThrow();
  });

  it('aceita ±1 passo, recusa reuso e código errado', () => {
    const s = gerarSegredoTotp();
    const agora = new Date('2026-11-20T15:00:00Z');
    const atual = passoTotp(agora);
    const codigo = gerarCodigoTotp(s, agora);
    expect(verificarTotp(s, codigo, agora)).toBe(atual);
    expect(verificarTotp(s, codigo, agora, atual)).toBeNull();
    expect(verificarTotp(s, gerarCodigoTotp(s, new Date(agora.getTime() - 30_000)), agora)).toBe(
      atual - 1,
    );
    expect(
      verificarTotp(s, gerarCodigoTotp(s, new Date(agora.getTime() + 90_000)), agora),
    ).toBeNull();
    expect(verificarTotp(s, 'abcdef', agora)).toBeNull();
    expect(uriTotp(s, 'a@b.c')).toMatch(/^otpauth:\/\/totp\/Kondify%3Aa%40b\.c\?secret=/);
  });

  it('códigos de recuperação no formato do contrato, hash com segredo', () => {
    const c = gerarCodigoRecuperacao();
    expect(c).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(hashCodigoRecuperacao(config, c)).toBe(
      hashCodigoRecuperacao(config, c.toLowerCase().replace('-', ' ')),
    );
    expect(hashCodigoRecuperacao(config, c)).not.toBe(
      hashCodigoRecuperacao(configTeste({ segredoSessao: 'outro-segredo' }), c),
    );
  });
});

describe('cifra AES-256-GCM com versão de chave', () => {
  it('cifra com nonce aleatório e decifra; contexto (AAD) e adulteração são recusados', () => {
    const a = cifrar(config, 'JBSWY3DPEHPK3PXP', 'totp:1');
    const b = cifrar(config, 'JBSWY3DPEHPK3PXP', 'totp:1');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decifrar(config, a, 'totp:1')).toBe('JBSWY3DPEHPK3PXP');
    expect(decifrar(config, a, 'totp:2')).toBeNull();
    const partes = a.split('.');
    const dados = Buffer.from(partes[3]!, 'base64url');
    dados[0] = dados[0]! ^ 1;
    expect(
      decifrar(config, [...partes.slice(0, 3), dados.toString('base64url')].join('.'), 'totp:1'),
    ).toBeNull();
    expect(decifrar(config, 'lixo')).toBeNull();
  });

  it('rotação: a chave anterior só decifra e marca para recifrar', () => {
    const antiga = configTeste({ chaveMestra: 'a'.repeat(64), chaveMestraVersao: 1 });
    const nova = configTeste({
      chaveMestra: 'b'.repeat(64),
      chaveMestraVersao: 2,
      chaveMestraAnterior: { chave: 'a'.repeat(64), versao: 1 },
    });
    const c = cifrar(antiga, 'segredo');
    expect(decifrar(nova, c)).toBe('segredo');
    expect(precisaRecifrar(nova, c)).toBe(true);
    const c2 = cifrar(nova, 'segredo');
    expect(c2.startsWith('v2.')).toBe(true);
    expect(precisaRecifrar(nova, c2)).toBe(false);
    expect(decifrar(antiga, c2)).toBeNull();
  });

  it('HMAC de token e de CPF (só igualdade, independe da máscara)', () => {
    expect(hashToken(config, 'abc')).toMatch(/^[0-9a-f]{64}$/);
    expect(hashCpf(config, '529.982.247-25')).toBe(hashCpf(config, '52998224725'));
    expect(hashCpf(config, '52998224725')).not.toBe(hashToken(config, '52998224725'));
    expect(iguaisSeguro('abc', 'abc')).toBe(true);
    expect(iguaisSeguro('abc', 'abd')).toBe(false);
    expect(iguaisSeguro('abc', 'abcd')).toBe(false);
  });
});

describe('senhas', () => {
  it('argon2id e conferência em tempo constante para usuário sem senha', async () => {
    const h = await gerarHashSenha('uma frase bem longa');
    expect(h.startsWith('$argon2id$')).toBe(true);
    expect(await conferirSenha(h, 'uma frase bem longa')).toBe(true);
    expect(await conferirSenha(h, 'outra frase longa')).toBe(false);
    expect(await conferirSenha(null, 'qualquer')).toBe(false);
    expect(await conferirSenha('lixo', 'qualquer')).toBe(false);
  });

  it('mínimo de 10 caracteres, lista de comuns, e-mail e nome', () => {
    expect(problemaNaSenha('curta')).toMatch(/10 caracteres/);
    expect(problemaNaSenha('1234567890')).toMatch(/comum/);
    expect(problemaNaSenha('Senha12345!')).toMatch(/comum/);
    expect(problemaNaSenha('aaaaaaaaaaaa')).toMatch(/comum/);
    expect(problemaNaSenha('carlos.silva99', { email: 'carlos.silva@x.com' })).toMatch(/e-mail/);
    expect(problemaNaSenha('carlos1234567', { nome: 'Carlos Síndico' })).toMatch(/nome/);
    expect(problemaNaSenha('cavalo bateria grampo correto')).toBeNull();
  });
});

describe('arquivos: magic bytes', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  it('detecta pelo conteúdo, não pelo nome', () => {
    expect(detectarTipo(png, 'foto.pdf')).toBe(TIPOS_ARQUIVO.png);
    expect(detectarTipo(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'x')).toBe(TIPOS_ARQUIVO.jpeg);
    expect(detectarTipo(Buffer.from('RIFF\0\0\0\0WEBPVP8 '), 'x')).toBe(TIPOS_ARQUIVO.webp);
    expect(detectarTipo(Buffer.from('%PDF-1.7\n'), 'x')).toBe(TIPOS_ARQUIVO.pdf);
    expect(detectarTipo(Buffer.from('a;b\n1;2\n'), 'planilha.csv')).toBe(TIPOS_ARQUIVO.csv);
    expect(detectarTipo(Buffer.from('a;b\n1;2\n'), 'planilha.txt')).toBeNull();
    expect(detectarTipo(Buffer.from('<svg onload=alert(1)>'), 'x.png')).toBeNull();
    expect(detectarTipo(Buffer.from('<html>'), 'x.csv')).toBe(TIPOS_ARQUIVO.csv);
    expect(detectarTipo(Buffer.from([0x4d, 0x5a, 0x90, 0]), 'x.csv')).toBeNull();
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('outro.txt')]);
    expect(detectarTipo(zip, 'x.xlsx')).toBeNull();
    const xlsx = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from('[Content_Types].xml ... xl/workbook.xml'),
    ]);
    expect(detectarTipo(xlsx, 'x')).toBe(TIPOS_ARQUIVO.xlsx);
  });

  it('nome seguro, caminho dentro da pasta e Content-Disposition', () => {
    expect(nomeSeguro('../../etc/passwd', TIPOS_ARQUIVO.pdf)).toBe('passwd');
    expect(nomeSeguro('C:\\x\\nota "fiscal".pdf', TIPOS_ARQUIVO.pdf)).toBe('nota fiscal.pdf');
    expect(nomeSeguro('.htaccess', TIPOS_ARQUIVO.pdf)).toBe('arquivo.pdf');
    expect(() => caminhoAbsoluto('/srv', '../etc/passwd')).toThrow();
    expect(contentDisposition('Ata ção.pdf', false)).toBe(
      `attachment; filename="Ata __o.pdf"; filename*=UTF-8''Ata%20%C3%A7%C3%A3o.pdf`,
    );
  });
});

describe('auditoria', () => {
  it('oculta campos sensíveis em antes/depois', () => {
    expect(
      ocultarSensiveis({ nome: 'A', senhaHash: 'x', credenciais: { a: 1 }, itens: [{ cpf: '1' }] }),
    ).toEqual({
      nome: 'A',
      senhaHash: '[oculto]',
      credenciais: '[oculto]',
      itens: [{ cpf: '[oculto]' }],
    });
  });
});
