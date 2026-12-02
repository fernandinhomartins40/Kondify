# App nativo do Kondify (Android e iOS)

Guia do dono para gerar, testar e publicar o app. Mesmo Capacitor 8 e mesmos workflows do Fuse Aprova (de onde este guia foi adaptado). **Nenhuma loja tem o app publicado ainda.** Decisões: [D52-mobile](DECISOES.md) (leitor de QR, splash e permissões).

- **Identificador nas duas lojas:** `br.com.kondify.app`.
- **API:** `https://www.kondify.com.br`, pelo HTTP nativo do Capacitor (sem CORS, cookie de sessão no armazenamento do sistema).
- **Keystore Android:** nova, só deste app. **App Store:** pode usar a mesma chave de API do App Store Connect e o mesmo time do Fuse Aprova.

## 1. Como o app é feito

| Parte | Onde | O que faz |
|---|---|---|
| Telas | `apps/web` (o mesmo React do site) | `pnpm --filter @kondify/web build:app` gera `apps/web/dist-app`; `scripts/verificar-bundle-app.mjs` reprova o build se aparecerem rotas proibidas |
| Casca nativa | `apps/mobile` (Capacitor 8) | Projetos `android/` e `ios/`, plugins nativos e `capacitor.config.ts` |
| Recursos nativos | `apps/web/src/nativo/` | Splash (`nativo.ts`), leitor de QR (`nativo.ts`), salvar e compartilhar arquivos (`arquivos.ts`). Chamam os plugins por `window.Capacitor.Plugins`: o `@kondify/web` não importa nada do Capacitor |
| Imagens do app | `apps/mobile/assets/` → `pnpm --filter @kondify/mobile assets` | Ícones, notificação e splash nos tamanhos de cada plataforma |

**O que o app tem:** as áreas de **gestão** (síndico e conselho), **morador** e **portaria**, com entrar, recuperar a senha e 2FA (PRD §5).

**O que o app não tem** (regras das lojas, PRD §5): cadastro de condomínio novo, assinatura e pagamento do SaaS, preços, `/super`, convite de prestador e páginas de marketing. Nenhum texto do app pode citar preço do Kondify nem onde assiná-lo. As cobranças do condomínio (boleto e Pix do próprio condomínio) aparecem normalmente: o dinheiro não passa pela plataforma.

### 1.1 Recursos nativos

- **Splash:** `launchAutoHide: false`; o `main.tsx` chama `SplashScreen.hide()` depois do primeiro render, só no app.
- **Leitor de QR (portaria › visitantes):** no app, o botão "Ler QR com a câmera" abre o leitor do sistema (`@capacitor/barcode-scanner`, tela cheia, só QR, câmera traseira). Cancelar não valida nada; câmera negada mostra o aviso e o código digitado continua. No navegador, o leitor é o `BarcodeDetector` (Chrome no Android e no Mac); Safari, Firefox e Chrome no Windows ficam com o código digitado ou a lista de esperados.
- **Fotos (ocorrências, encomendas, manutenção):** pelo seletor de arquivo do sistema, que oferece a câmera e a galeria. No app não há `capture`, então a pessoa escolhe.
- **Arquivos (PDF, exportações):** vão para o cache do app e abrem o compartilhamento do sistema (Filesystem e Share).
- **Notificações:** o app ainda não recebe notificações (não há push remoto nem lembrete local); o Perfil avisa isso e os avisos chegam por e-mail e pelos outros canais. O plugin de notificações locais e o de atualização (`@capawesome/capacitor-app-update`) estão instalados, mas nenhum código os usa ainda.
- **Botão voltar do Android:** comportamento padrão do Capacitor (volta no histórico; na primeira tela, sai). Diálogos abertos fecham pelo evento `kondify:voltar` quando alguém o disparar; hoje ninguém dispara no app.

### 1.2 Permissões

| Plataforma | Permissão | Para quê |
|---|---|---|
| Android | `INTERNET` | API |
| Android | `CAMERA`, com `android.hardware.camera` **não obrigatório** | Leitor de QR e foto tirada na hora. Aparelho sem câmera instala e digita o código |
| Android | `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK` | Vêm do manifesto do plugin de notificações locais (instalado, ainda sem uso) |
| Android | `VIBRATE`, `ACCESS_NETWORK_STATE` | Vêm dos plugins (vibração e ML Kit do leitor de QR) |
| Android | removidas: `SCHEDULE_EXACT_ALARM`, `USE_EXACT_ALARM` | A Play exige declaração para alarme exato |
| iOS | `NSCameraUsageDescription` | Leitor de QR e "Tirar foto" no seletor de arquivo. **Sem esse texto o iOS fecha o app** ao abrir a câmera |
| iOS | `NSPhotoLibraryUsageDescription` | Escolher foto da galeria para anexar |

A galeria no Android usa o seletor do sistema: nada de `READ_MEDIA_IMAGES` nem armazenamento. O `minSdkVersion` é **26** (Android 8.0), exigência do leitor de QR.

## 2. Rodar no computador

Requisitos:
- **Android:** Android Studio com SDK 36 e **JDK 21**.
- **iOS:** um Mac com Xcode 26 só para rodar no simulador local; para a loja, o build é no GitHub Actions (seção 5).

```bash
pnpm install
pnpm --filter @kondify/mobile sync          # build web (modo app) + copia para android/ e ios/
pnpm --filter @kondify/mobile android:abrir # abre no Android Studio → Run no celular/emulador
pnpm --filter @kondify/mobile ios:abrir     # (no Mac) abre no Xcode → Run no simulador
```

Build do Android pela linha de comando (com o JDK 21 no `JAVA_HOME`): `cd apps/mobile/android && ./gradlew assembleDebug`.

Para testar contra outra API, use `VITE_API_URL=https://... pnpm --filter @kondify/mobile sync`.

**Depois de trocar as imagens em `apps/mobile/assets/`**, rode `pnpm --filter @kondify/mobile assets` e o `sync` de novo.

**Plugin novo:** instale em `apps/mobile` (versão exata), rode o `sync` e commite o que ele muda (`capacitor.settings.gradle`, `capacitor.build.gradle`, `CapApp-SPM/Package.swift`). Confira as permissões e o manifesto de privacidade (seção 7).

## 3. Play Store

### 3.1 Uma vez só: chave de upload

Gere a keystore no seu computador e **guarde-a no cofre de senhas**. Sem ela, você não publica atualizações (a Play App Signing ajuda a recuperar, mas dá trabalho).

```bash
keytool -genkeypair -v -keystore kondify-upload.jks -alias kondify-upload \
  -keyalg RSA -keysize 2048 -validity 10000
# Base64 para o secret do GitHub (Linux/macOS: base64 -w0; Windows PowerShell abaixo)
[Convert]::ToBase64String([IO.File]::ReadAllBytes("kondify-upload.jks")) | Set-Clipboard
```

No GitHub, em Settings → Secrets and variables → Actions, crie:

| Secret | Valor |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | o conteúdo copiado acima |
| `ANDROID_KEYSTORE_PASSWORD` | a senha da keystore |
| `ANDROID_KEY_ALIAS` | `kondify-upload` |
| `ANDROID_KEY_PASSWORD` | a senha da chave |

### 3.2 Gerar o AAB

1. No GitHub, abra Actions → **App Android** → Run workflow e informe a versão (por exemplo, `1.0.0`).
2. O artefato traz `app-release.aab` (Play Store) e `app-debug.apk` (instalar direto num celular de teste). Sem os secrets, o AAB sai sem assinatura: serve só para conferir o build.
3. O `versionCode` é o número da execução, então ele sempre cresce.

O envio do AAB e a ficha podem ser feitos pela API do Google Play (conta de serviço do dono, fora do repositório).

### 3.3 Play Console

1. **Criar o app:** nome **Kondify**; idioma português (Brasil); app, gratuito.
2. **Play App Signing:** aceite. O Google guarda a chave de assinatura; a sua keystore é só a de upload.
3. **Conteúdo do app:**
   - **Política de privacidade:** `https://www.kondify.com.br/privacidade`.
   - **Acesso ao app:** "Todas ou algumas funcionalidades são restritas". Informe contas de demonstração (síndico, morador e porteiro) de um condomínio "(DEMO)" (docs/TESTES.md).
   - **Anúncios:** não.
   - **Público-alvo:** 18 anos ou mais.
   - **Segurança dos dados:** seção 7.1.
   - **Exclusão de conta:** informar onde a pessoa pede a exclusão no app e o link web da política de privacidade (conferir a tela antes de enviar).
   - **App financeiro:** não é banco nem intermediador de pagamento; mostra as cobranças do condomínio, pagas direto ao banco do condomínio.
4. **Ficha da loja:** textos e imagens (seção 6).
5. **Testes:** primeiro **Teste interno**, depois **Teste fechado**. Contas pessoais novas no Google Play precisam de um teste fechado com 12 testadores por 14 dias antes da produção.
6. **Produção:** envie para revisão.

## 4. O que conferir no celular antes de publicar

- **Abertura:** a splash some sozinha em até ~1 s e mostra a tela de entrar (Android e iOS, app fechado e voltando do segundo plano).
- **Entrar** como síndico, morador e porteiro de um condomínio "(DEMO)"; o 2FA funciona.
- **Portaria › visitantes › Ler QR com a câmera:**
  - na primeira vez o sistema pede a câmera com o texto em português;
  - o QR de um convite de morador é lido e a entrada é registrada uma vez só;
  - fechar o leitor sem ler não valida nada;
  - negar a câmera mostra "Não foi possível usar a câmera" e o código digitado continua funcionando;
  - depois de negar, liberar em Ajustes do aparelho e tentar de novo.
- **Foto em ocorrência, encomenda e manutenção:** "Tirar foto" abre a câmera sem fechar o app (iOS: confirma o `NSCameraUsageDescription`); escolher da galeria também funciona.
- **Arquivos:** baixar um PDF (boleto, prestação de contas) abre o compartilhamento do sistema.
- **Botão voltar do Android:** volta entre telas e, na primeira tela, sai do app.
- **Aparelho sem câmera ou Android 8:** instala; a portaria aceita o código digitado.
- Nenhuma tela do app mostra preço, assinatura do Kondify, cadastro de condomínio novo ou `/super`.

## 5. App Store (sem Mac: build e envio pelo GitHub Actions)

O Xcode só é necessário para **compilar e assinar**; o resto (criar o app, ficha, TestFlight, revisão) é no site do App Store Connect. Quem compila é o macOS do GitHub (`macos-26`, Xcode 26, exigido pela Apple desde 28/04/2026), com a assinatura automática pela chave de API: não há certificado `.p12` nem perfil para gerar à mão.

1. **Apple Developer Program** ativo.
2. **App Store Connect → Apps → + → Novo app:** plataforma iOS; nome **Kondify**; idioma principal **Português (Brasil)**; ID do pacote **br.com.kondify.app** (se não aparecer, registre em developer.apple.com → Certificates, IDs & Profiles → Identifiers → +, App IDs, "Explicit", sem capabilities extras); SKU `kondify-ios`; acesso total.
3. **Chave de API:** App Store Connect → Users and Access → Integrations → App Store Connect API → Team Keys → **+**; nome `GitHub Actions`; acesso **Admin** (com papel menor o Xcode não cria o certificado de distribuição na nuvem). Baixe o `AuthKey_XXXX.p8` (só baixa uma vez) e anote o **Key ID** e o **Issuer ID**. A chave do Fuse Aprova serve.
4. **Team ID:** developer.apple.com → Account → Membership details.
5. **Secrets do GitHub:** `APPSTORE_API_KEY_ID`, `APPSTORE_API_ISSUER_ID`, `APPLE_TEAM_ID` e `APPSTORE_API_KEY_P8` (o texto inteiro do `.p8`). Pelo terminal: `gh secret set APPSTORE_API_KEY_P8 < AuthKey_XXXX.p8`.
6. **GitHub → Actions → App iOS → Run workflow**, com a versão (ex. `1.0.0`). O build é o número da execução. **Sem os secrets, o workflow só compila para o simulador** (confere o projeto e falha se o `xcodebuild` falhar).
7. Em 10 a 30 minutos o build aparece em **TestFlight** → Internal Testing.
8. **Ficha e revisão:**
   - **Privacidade do app:** seção 7.2; sem rastreamento.
   - **Informações para revisão:** contas de demonstração (síndico, morador e porteiro) e um QR de convite de teste para a portaria. Nota ao revisor: "O Kondify é contratado pelo condomínio no site; o app não vende nada nem indica onde comprar e só dá acesso a contas já existentes (diretriz 3.1.3(f)). As cobranças exibidas são do condomínio, pagas direto ao banco dele."
   - **Exportação de criptografia:** já declarada no `Info.plist` (`ITSAppUsesNonExemptEncryption = false`, só HTTPS).
   - **Capturas de tela:** só de iPhone (6,9" e 6,5").

Se o envio falhar com erro de certificado ("No signing certificate" / "maximum number of certificates"): developer.apple.com → Certificates, revogue certificados "Apple Development" antigos criados pelo CI e rode de novo.

## 6. Imagens: dimensões exatas

### 6.1 Imagens do app

Ficam em `apps/mobile/assets/`. Depois de trocá-las, rode `pnpm --filter @kondify/mobile assets`.

| Arquivo | Tamanho | Regras |
|---|---|---|
| `icone.png` | 1024×1024 | Opaco, arte de ponta a ponta, **sem cantos arredondados**. iOS e Android antigo |
| `icone-frente.png` | 1024×1024 | Fundo transparente; a arte dentro do **círculo central de 676 px**. Frente do ícone adaptativo do Android |
| `icone-fundo.png` | 1024×1024 | Opaco; fundo liso, sem a marca. Fundo do ícone adaptativo |
| `icone-monocromatico.png` | 1024×1024 | Fundo transparente; a silhueta da frente **toda branca**. Ícone temático do Android 13+ |
| `notificacao.png` | 96×96 | Fundo transparente; silhueta **100% branca**, margem de 4 px. Barra de status do Android |
| `splash-icone.png` | 1024×1024 | Fundo transparente; a marca dentro do **círculo central de 676 px**. Composta sobre o fundo `#F4F7F6` |

Hoje essas fontes são **provisórias**.

### 6.2 Imagens da loja

| Loja | Item | Tamanho | Formato |
|---|---|---|---|
| Play Store | Ícone do app | 512×512 | PNG 32 bits, até 1 MB |
| Play Store | Gráfico de recursos | 1024×500 | PNG 24 bits **sem transparência** ou JPEG |
| Play Store | Capturas de celular | 1080×1920 (9:16), de 4 a 8 | PNG 24 bits ou JPEG, até 8 MB cada |
| App Store | Capturas iPhone 6,9" | 1320×2868, de 3 a 10 | PNG ou JPEG, RGB, **sem transparência** |
| App Store | Capturas iPhone 6,5" (opcional) | 1284×2778 | Idem |

**As capturas precisam mostrar o app de verdade** (condomínio "(DEMO)"). Pode emoldurar com fundo da marca e título curto, mas não invente telas nem funções. Não mostre preço do Kondify.

## 7. Lista de verificação de privacidade das lojas

### 7.1 Google Play: Segurança dos dados

- [ ] **Coleta dados?** Sim. **Compartilha com terceiros?** Não (hospedagem e e-mail processam em nome do Kondify e não contam como compartilhamento).
- [ ] **Dados coletados** (ligados ao usuário, finalidade "Funcionalidade do app" e "Gerenciamento da conta"): nome, e-mail, telefone, outros IDs (CPF); fotos (anexadas pela pessoa em ocorrências, encomendas e manutenção); atividade no app e outro conteúdo gerado (ocorrências, mensagens, votos). Conferir com as telas antes de enviar.
- [ ] **Não coletados:** localização, contatos, agenda, áudio, saúde, identificador de publicidade, dados do dispositivo para análise. As imagens da câmera no leitor de QR não saem do aparelho (só o texto do QR vai para a API).
- [ ] **Criptografia em trânsito:** sim (HTTPS).
- [ ] **Permissões do AAB** (Play Console › Pacote › Permissões): as da seção 1.2. **Não** pode aparecer `SCHEDULE_EXACT_ALARM`, `USE_EXACT_ALARM`, armazenamento, localização nem `AD_ID`.

### 7.2 Apple App Store: Privacidade do app

- [ ] **Rastreamento:** não. Sem IDFA, sem App Tracking Transparency, sem SDK de análise ou anúncios.
- [ ] **Dados ligados ao usuário, finalidade "Funcionalidade do app":** informações de contato (nome, e-mail, telefone), identificadores (ID do usuário), fotos ou vídeos, uso (interações), conteúdo do usuário (outros).
- [ ] **`PrivacyInfo.xcprivacy`** (`apps/mobile/ios/App/App/`): `NSPrivacyTracking = false`; os dados acima; Required Reason APIs: data de arquivo (`C617.1`) e UserDefaults (`CA92.1`). Ao adicionar plugin novo, confira se ele traz o próprio manifesto.
- [ ] **Info.plist:** `NSCameraUsageDescription` e `NSPhotoLibraryUsageDescription` em português (seção 1.2).
- [ ] **Capabilities:** sem Push Notifications e sem Background Modes.
