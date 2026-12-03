# Plano de desenvolvimento do SmartEntry (Raspberry Pi)

PCS3848 · Sistemas Embarcados · Poli-USP

Este plano cobre o lado Raspberry Pi da fechadura SmartEntry: a interface web, a ponte ZigBee e a réplica local de usuários (`raspberry_pi/smart-entry`). A fechadura (ESP32-H2, pasta `fechadura/`) é desenvolvida por outro time e aparece aqui como a interface que precisamos combinar.

Atualizado em 27 de novembro de 2026. A instalação e as evidências de validação estão em [`deploy-raspberry-pi.md`](deploy-raspberry-pi.md). A base do coordenador está em [`zigbee-coordenador.md`](zigbee-coordenador.md).

## Situação

| Fase | Tema | Situação |
|---|---|---|
| 0 | Ajustes na base | Concluída |
| 1 | Testes automatizados | Concluída |
| 2 | Interface web (`apps/web`) | Implementada, falta validar no navegador |
| 3 | Deploy no Raspberry Pi | Instalado e validado com simulador; atualização e queda de energia pendentes |
| 4 | ZigBee real | Transporte v1 implementado no Pi e parcialmente implementado no ESP32-H2. Pendências de firmware e bancada |
| 5 | Revisão de segurança | HTTPS, cookies e loopback verificados. Prazo dos comandos e credenciais de teste bloqueiam a ativação real |
| 6 | Integração e validação | Planejada |
| 7 | RFID | Opcional |

Na revisão de 27/11, passaram 96 testes locais no Windows (14 em `apps/web`, 22 em `packages/db`, 60 em `apps/zigbee`), a checagem de tipos e o build web com Webpack. O lint terminou com dois avisos de parâmetros não usados no simulador. A instalação padrão tentou recompilar `better-sqlite3` e falhou por falta das ferramentas C++ do Visual Studio. A revisão usou o binário incluído no pacote, em uma cópia temporária instalada sem scripts. A compilação do firmware e a validação física seguem pendentes.

### Achados da revisão de 27/11

| Área | Achado | Pendência |
|---|---|---|
| Boot do ESP32-H2 | Com NVS vazia, `initDb()` devolve o erro de contador ausente mesmo após tentar criá-lo. O boot aborta antes de iniciar teclado e Zigbee. [Banco do firmware](../../../fechadura/main/db.c) · [Inicialização](../../../fechadura/main/smart_entry_main.c) | Tratar e persistir a criação do contador. Validar primeiro boot e reinício. |
| Build e papel Zigbee | O `sdkconfig` seleciona a biblioteca de coordenador/roteador. O firmware pede dispositivo final. Os arquivos `.a` exigidos pelo CMake estavam ausentes na cópia revisada. [sdkconfig](../../../fechadura/sdkconfig) · [Configuração Zigbee](../../../fechadura/main/communication/communication.h) | Restaurar as bibliotecas, alinhar o perfil e validar o pareamento. |
| Prazo dos comandos | O ESP ecoa o prazo na resposta e pode executar um comando autenticado que já venceu. [Servidor Zigbee do ESP](../../../fechadura/main/communication/data_stream_server.c) | Validar relógio e prazo antes de aplicar alterações ou abrir a porta. |
| Credenciais de teste | O boot inclui usuários de teste. O firmware tem uma chave de aplicação padrão e registra códigos TOTP no log serial. [Banco](../../../fechadura/main/db.c) · [Chave da aplicação](../../../fechadura/main/communication/storage.c) · [Log TOTP](../../../fechadura/main/password.c) | Remover esses caminhos da configuração de uso real e validar o provisionamento. |
| Teclado | A instrução do painel foi alinhada ao firmware. Para abrir, digite os seis dígitos do app autenticador. O firmware identifica o slot pelo código e usa `#` para fechar a porta. [Painel](../apps/web/components/register-user-dialog.tsx) · [Firmware](../../../fechadura/main/smart_entry_main.c) | Validar cadastro, código e evento de acesso em bancada. |
| Estado no painel | Com o simulador desconectado, `/health` informou `lockConnected: false` e `/status` devolveu HTTP 200 com o estado salvo. [API](../apps/zigbee/src/server.ts) · [Painel](../apps/web/components/status-panel.tsx) | Sinalizar que o estado exibido está desatualizado durante a desconexão. |
| Teste embarcado | A suíte ainda procura a mensagem `Hello world!` do projeto de exemplo. [Suíte](../../../fechadura/pytest_smart_entry.py) | Atualizar a suíte para verificar o boot e o fluxo do firmware atual. |

### Próximos passos imediatos

1. Validar a interface no navegador e no celular (Fase 2), incluindo avisos de erro, QR e largura pequena.
2. Validar atualização e recuperação após queda de energia conforme [`deploy-raspberry-pi.md`](deploy-raspberry-pi.md). Instalação com simulador, HTTPS, portas e reboot já verificados no Pi (Fase 3).
3. Corrigir os bloqueios de boot, prazo e credenciais do ESP32-H2 e alinhar a configuração de dispositivo final. Em seguida, validar o NovaDigital ANT-DONGLE e a integração v1 em bancada (Fases 4 e 5).

Já implementados: bloqueio de operações concorrentes, recuperação por sync após timeout de cadastro/remoção, tratamento de respostas inválidas da API, execução de produção com `tsx`, unidades systemd, Caddyfile e modelos de ambiente em `deploy/`. O deploy com simulador foi validado no Pi 3B+ (Debian 13 arm64) em 9 de outubro de 2026, incluindo login HTTPS e reboot. Build no Pi usa `build:pi` com Webpack e `SMART_ENTRY_LOW_MEMORY_BUILD=1`; Turbopack excedeu a memória disponível. Integração real, atualização e resistência a quedas de energia continuam pendentes.

## Arquitetura

Dois processos isolados no systemd. Só o Caddy fica exposto na rede; o Next e o `apps/zigbee` escutam apenas em `127.0.0.1`. O pacote `packages/shared` (contratos Zod) é usado pela web, pelo `apps/zigbee` e pelo banco.

```mermaid
flowchart TB
  browser["Navegador do admin<br/>celular ou PC na LAN"]

  subgraph pi["Raspberry Pi 3B+ · Raspberry Pi OS 64-bit · systemd"]
    caddy["Caddy · tls internal<br/>0.0.0.0:443 · Fase 3"]
    web["apps/web · Next.js 16<br/>127.0.0.1:3000<br/>login · início · usuários · acessos"]
    zigbee["apps/zigbee · Node<br/>127.0.0.1:4000<br/>rotas HTTP · services · TOTP"]
    stub["Stub da fechadura<br/>(desenvolvimento)"]
    transport["Transporte ZigBee<br/>Fase 4"]
    db[("SQLite · WAL<br/>users · lock_status<br/>access_log · link_state")]
    dongle["NovaDigital ANT-DONGLE<br/>zigbee-herdsman · Fase 4"]
  end

  lock["Fechadura ESP32-H2<br/>dispositivo final · receptor ativo no firmware atual<br/>clusters 0x000A · 0xFC00"]

  browser -- "HTTPS :443" --> caddy
  caddy -- "HTTP 127.0.0.1:3000" --> web
  web -- "HTTP 127.0.0.1:4000" --> zigbee
  zigbee --> db
  zigbee -.-|LockTransport| stub
  zigbee -.-|LockTransport| transport
  transport --> dongle
  dongle -- "ZigBee 802.15.4 · AES-128 + HMAC" --> lock

  classDef done fill:#e0efe5,stroke:#2b784a,color:#17201d
  classDef planned fill:#eceeec,stroke:#74817c,stroke-dasharray:5 4,color:#17201d
  classDef external fill:#f0e5f2,stroke:#7a4686,stroke-dasharray:2 3,color:#17201d
  class web,zigbee,stub,db done
  class caddy,transport,dongle planned
  class lock external
```

Legenda: verde = implementado · cinza tracejado = planejado · roxo pontilhado = outro time (firmware).

### Fluxos principais

- **Destravar:** a web chama `POST /unlock`, o `apps/zigbee` envia `unlock` pelo protocolo v1 com HMAC e espera a confirmação. Sem resposta em 15 s, devolve 504. Sucesso ou falha vão para o log como `remote`.
- **Cadastrar:** o Pi gera o segredo TOTP, envia com `setUser` e só grava o usuário depois da confirmação, sem o segredo. A web mostra o QR code uma única vez.
- **Sincronizar:** no boot, na reconexão do coordenador e pelos botões da interface. `listSlots` devolve o estado da porta e os slots ocupados. O Pi atualiza o estado salvo, preserva os nomes dos usuários por slot e grava `synced_at`.
- **Status:** o painel exibe o último estado salvo pelo Pi. **Consultar fechadura** solicita uma leitura Zigbee sob demanda. O Pi também registra os eventos de mudança enviados pela fechadura.
- **Hora:** a fechadura lê a hora do Pi no boot e periodicamente para manter a precisão do protocolo v1. O Pi só informa hora válida com NTP confirmado.

## Fases

### Fase 0 · Ajustes na base · Concluída

Pronto quando todas as rotas funcionam contra o stub, inclusive os casos de erro.

- [x] Interface `LockTransport` no formato do protocolo
- [x] Erros tipados e stub configurável (atraso ou fechadura inacessível)
- [x] Sync com merge por slot, mantendo os nomes e gravando `synced_at`
- [x] Sync automático na inicialização, sem travar o servidor
- [x] Segredo TOTP de 32 bytes e URI `otpauth://`
- [x] Tabelas `access_log` e `link_state`; slot limitado a 0–9 no banco
- [x] Rotas `PATCH`, `DELETE /users/:id`, `/health`, `/access-log` e erros 409, 503, 504

### Fase 1 · Testes automatizados · Concluída

Pronto quando `pnpm run test` passa.

- [x] Runner `node:test` via `tsx --test`, sem dependência nova
- [x] `packages/db`: merge, transação, limite do log, contador, migrações
- [x] `apps/zigbee`: todas as rotas, erros 400 a 504, TOTP
- [x] Task `test` no Turborepo
- [x] Regressões: operações concorrentes, cadastro/remoção confirmados após timeout e resposta inválida da API

### Fase 2 · Interface web · Falta validar no navegador

Pronto quando o fluxo completo funciona no navegador contra o stub.

- [x] Login: `pnpm hash-password`, página `/login`, sessão de 12 h, bloqueio após 5 erros por minuto
- [x] Sessão verificada em toda página, ação e rota de API
- [x] Cliente tipado para `127.0.0.1:4000`, incluindo o caso do serviço fora do ar
- [x] Início: último estado da porta, consulta sob demanda e botão destravar com espera
- [x] Usuários: lista, cadastro com QR mostrado uma vez, renomear, remover, sync
- [x] Acessos com falhas em destaque e o nome gravado no momento do evento
- [x] Avisos para fechadura desconectada e serviço fora do ar
- [x] Migrações do banco por `PRAGMA user_version`
- [ ] Validar no navegador: cadastro com QR no celular, destravar, renomear, remover, largura de celular
- [ ] Validar avisos com serviço parado, fechadura inacessível e confirmação atrasada; recuperar cadastro sem QR removendo e cadastrando novamente
- [ ] Sinalizar o estado salvo como desatualizado quando a fechadura estiver desconectada

Login, logout, proteção das páginas e avisos de erro já foram testados por HTTP.

### Fase 3 · Deploy no Raspberry Pi · Instalado com simulador

Pronto quando o painel abre via HTTPS no Pi e volta sozinho depois de um reinício.

- [x] Node 22.23.3 arm64, npm 10.9.9, pnpm 12.4.2, `build-essential` e `python3`
- [x] Execução de produção do `apps/zigbee`: `tsx src/index.ts`; `build` valida tipos com `tsc --noEmit`
- [x] Modelos systemd, Caddy e ambientes em `deploy/`; web de produção vinculada a `127.0.0.1`
- [x] Roteiro de instalação, atualização, backup e recuperação em [`deploy-raspberry-pi.md`](deploy-raspberry-pi.md)
- [x] `/var/lib/smart-entry` para dados e `/etc/smart-entry` para segredos (permissão 600)
- [x] Serviços `smart-locker-web` e `smart-locker-zigbee` com `Restart=always`
- [x] Caddy com `tls internal` na frente do Next; login validado por HTTPS
- [x] Usuário do serviço no grupo `dialout`
- [x] Build, 50 testes, typecheck e lint no Pi; build com Webpack e um worker
- [x] Reboot real: web, ponte e Caddy retornaram automaticamente
- [ ] Executar atualização e teste de tirar o Pi da tomada; registrar evidências

### Fase 4 · ZigBee real · Lado Pi implementado para proposta v1

Pronto quando todas as rotas funcionam com a fechadura real. Depende do dongle em mãos e do protocolo combinado.

- [x] Base de bancada com `zigbee-herdsman`: identidade persistente, diagnóstico, pareamento restrito e probe Basic; validação física pendente
- [ ] Spike: NovaDigital ANT-DONGLE pareando um ESP32-H2 de teste como dispositivo final; Pi coordenador
- [ ] Chave de rede aleatória; pareamento só por script
- [x] `ZigbeeLockTransport` para a [proposta v1](protocolo-zigbee-v1.md), com testes simulados no Pi
- [x] HMAC com contador uint32 persistido em `link_state`, sem wrap; WAL com synchronous FULL
- [x] Time-guard no serviço e na CLI, interceptando respostas automáticas do herdsman
- [x] Opt-in `SMART_ENTRY_TRANSPORT=zigbee` + `SMART_ENTRY_ZIGBEE_PROTOCOL=smart-entry-v1`; prazo de 8 s no envelope e timeout de 12 s no transporte
- [x] Recuperação persistente de usuários, sessões/eventos autenticados, supervisão/reconexão e shutdown limitado; validação física pendente
- [ ] Garantir que comandos não executem após o encerramento definitivo da promessa; limitar comandos pendentes e validar recuperação após reiniciar a ponte

### Fase 5 · Revisão de segurança · Parcial

Depende das Fases 3 e 4.

- [x] HTTPS ativo; cookies `HttpOnly`, `Secure` e `SameSite=Strict`, conferidos após login
- [ ] Pareamento fechado; chaves com permissão 600
- [ ] Teste de replay: comando reenviado é rejeitado
- [x] Apps só em `127.0.0.1`, conferido com `ss -tlnp`

### Fase 6 · Integração e validação · Planejada

Depende das Fases 4 e 5.

- [ ] Cadastro → QR no celular → seis dígitos do app na fechadura → porta abre → log
- [ ] Latência do destravamento remoto medida
- [ ] Fechadura desligada: erro claro e dados consistentes
- [ ] 11º usuário rejeitado
- [ ] Pi sem internet não passa hora errada à fechadura
- [ ] Queda de energia durante um sync; evidências de RNF2 a RNF5

### Fase 7 · RFID · Opcional

Fica para o fim, se houver tempo.

- [ ] Modo de cadastro do cartão na fechadura
- [ ] Botão de cadastro na tela de usuários
- [ ] Método `rfid` no log de acessos

## Decisões

As marcadas com "(firmware)" são propostas que o time do firmware precisa confirmar.

| # | Tema | Decisão |
|---|---|---|
| B1 | Protocolo ZigBee (firmware) | O cluster `0xFC00` carrega comandos e eventos, incluindo abertura. O cluster Time `0x000A` fornece a hora. Na sincronização, o ESP informa os slots e o Pi mantém os nomes exibidos no painel. |
| B2 | Dongle | NovaDigital ANT-DONGLE, acessado por `/dev/serial/by-id`. Driver `zstack`, TI ZNP 2.7.1 revisão 20240710, 115200 baud sem RTS/CTS, confirmados por SSH. Modelo exato do rádio ainda não identificado. Pi como coordenador. |
| B3 | Energia da fechadura (firmware) | A proposta usa sleepy end device com poll de 3–5 s e poll rápido após atividade. O firmware atual solicita receptor ativo. Medir consumo e latência em bancada. Timeout de 15 s na web. |
| B4 | Login do admin | Um admin, só senha, hash `scrypt` em `ADMIN_PASSWORD_HASH`, sessão com `iron-session` de 12 h, limite global de tentativas. |
| B5 | Criptografia (RNF3) | Chave de rede aleatória, pareamento só no cadastro, HMAC + contador nos comandos, HTTPS via Caddy. |
| B6 | Cadastro (firmware) | O Pi gera o segredo TOTP de 32 bytes, envia à fechadura e mostra o QR uma vez. O segredo não fica guardado no Pi. |
| B7 | Log de acessos | Sim: últimos 500 eventos, com o nome do slot gravado no momento do evento. |
| B8 | Autenticação (firmware) | Digitar os seis dígitos do TOTP. A fechadura identifica o slot pelo código. RFID fica opcional para o fim. |
| B9 | Status na web | Consulta manual e atualização do estado salvo após o comando de destravar. |
| B10 | Hora do TOTP (firmware) | Sem módulo RTC. O Pi só informa a hora se sincronizada por NTP; a fechadura recusa saltos grandes. |

## API interna do `apps/zigbee`

Escuta em `127.0.0.1:4000` e só a web chama. Toda escrita vai primeiro à fechadura; a réplica só muda depois da confirmação. Os formatos dos dados estão em `packages/shared/src/index.ts`.

| Rota | O que faz | Erros |
|---|---|---|
| `GET /health` | Processo vivo e conexão com a fechadura | — |
| `GET /status` | Último estado salvo, inclusive quando a fechadura está desconectada | — |
| `POST /unlock` | Destrava, espera a confirmação e registra no log | 409, 503, 504 |
| `GET /users` | Lista da réplica | — |
| `POST /users` | Cadastra `{id, name}` e devolve o `totpUri` uma vez | 400, 409, 503, 504 |
| `PATCH /users/:id` | Renomeia, só no Pi | 400, 404, 409 |
| `DELETE /users/:id` | Remove da fechadura e depois da réplica | 400, 404, 409, 503, 504 |
| `POST /sync` | Sincronização completa com merge por slot | 409, 503, 504 |
| `GET /access-log?limit=` | Últimos acessos, do mais novo ao mais antigo | 400 |

Códigos: 400 entrada inválida · 404 usuário ou rota inexistente · 409 conflito (slot ocupado, operação pendente ou sync necessário) · 503 fechadura inacessível · 504 fechadura não respondeu a tempo.

Operações na fechadura são exclusivas: enquanto uma confirmação estiver pendente, outro comando, sync ou renomeação recebe 409 com `code: lock-busy`. As leituras continuam disponíveis. Um timeout de cadastro/remoção exige sync antes de novas alterações (`code: sync-required`); o bloqueio permanece até a operação original terminar. Sync recupera um cadastro tardio sem QR: remova esse slot e cadastre novamente. Destravamento continua permitido após o comando pendente terminar, mesmo com sync de usuários necessário. No transporte real proposto, a necessidade de sync é persistida em `lock_recovery` e o contador de listSlots impede comandos anteriores de executar após o sync, desde que o ESP implemente o contrato. As garantias físicas ainda precisam de validação.

## Modelo de dados

SQLite em modo WAL. A réplica pode ser reconstruída por um sync; o contador do HMAC não pode. Por isso o esquema evolui por migrações numeradas (`PRAGMA user_version`, em `packages/db/src/schema.ts`), sem nunca recriar o banco.

| Tabela | Colunas | Observação |
|---|---|---|
| `users` | `id, name, has_totp, has_rfid, created_at, synced_at` | Slot 0–9 como chave. Sem segredo TOTP. O nome é dado do Pi. |
| `lock_status` | `locked, updated_at` | Linha única. Começa travada (RNF4). |
| `access_log` | `id, slot, user_name, method, result, received_at` | Últimos 500 eventos. `user_name` é o nome do slot no momento do evento. `method`: `totp`, `rfid` ou `remote`. |
| `link_state` | `hmac_counter` | Linha única. Uint32 sem wrap; reservado antes de transmitir. |
| `lock_recovery` | `sync_required` | Persiste necessidade de sincronização após escrita incerta/reinício. |

## Protocolo ZigBee proposto

A [proposta SmartEntry v1](protocolo-zigbee-v1.md) é o contrato implementado no Raspberry, com envelope binário, vetores de interoperabilidade, chave de aplicação de 32 bytes, HMAC-SHA1 truncado em 16 bytes, contador uint32, deadline e sessão de eventos. O ESP já contém uma implementação parcial do v1.

Todos os comandos e eventos usam `0xFC00` no endpoint 1, inclusive abertura. Time usa `0x000A`. A proposta anterior de Door Lock `0x0101` com HMAC no campo PIN foi substituída. Nenhum comando de abertura é enviado por esse cluster na implementação v1.

Antes de ativar o transporte real, fechar os achados de firmware e validar em bancada o provisionamento da chave, a persistência do contador, a rejeição de comandos vencidos, a precisão do relógio, a atuação física e a recuperação após perda ou regressão do contador.

## Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Integração ZigBee atrasar ou não funcionar | Alto | Spike cedo; o stub mantém a web e os testes andando |
| Destravamento lento por causa do sono da fechadura | Médio | Poll de até 5 s, timeout de 15 s e mensagem de espera na tela |
| Herdsman responder pedidos de hora sozinho | Médio | Interceptação implementada com testes; confirmar no spike físico |
| Banco do Pi perdido zera o contador do HMAC | Médio | Combinar com o firmware um re-pareamento ou ressincronização do contador |
| Execução de produção ainda não validada em arm64 | Médio | `tsx` definido como runtime; instalar dependências e validar serviços no Pi na Fase 3 |
| `better-sqlite3` não compilar no Pi | Baixo | `build-essential` e `python3`; testar logo na Fase 3 |
| Cartão SD corromper em queda de energia | Médio | Backup consistente; sync recupera slots, mas não nomes, histórico ou contador HMAC. Perda/regressão do contador exige recuperação acordada com o firmware |
| `iron-session` 9 exige Node 22.13+ | Baixo | Instalar Node 22 LTS no Pi na Fase 3 |

## Como rodar em desenvolvimento

Requisitos: Node 22.13 ou mais novo e pnpm 12 (`npm install -g pnpm@12.4.2`). Os comandos abaixo rodam dentro de `raspberry_pi/smart-entry`.

1. Instale as dependências:
   ```bash
   pnpm install
   ```
2. Gere a senha do painel. Dentro de `apps/web`, rode o comando abaixo e cole as duas linhas que ele imprime num arquivo novo `apps/web/.env.local` (o arquivo não vai para o git):
   ```bash
   pnpm hash-password
   ```
3. Suba a web e o `apps/zigbee` (com a fechadura simulada) e abra http://localhost:3000:
   ```bash
   pnpm exec turbo run dev --filter=web --filter=zigbee
   ```
4. Rode as verificações:
   ```bash
   pnpm run test
   pnpm run typecheck
   pnpm run lint
   ```

Para simular falhas da fechadura, suba o `apps/zigbee` com `SMART_ENTRY_FAKE_UNREACHABLE=1` (erro 503) ou `SMART_ENTRY_FAKE_DELAY_MS=20000` (erro 504).

No Windows, use `pnpm exec turbo run <script> --filter=<pacote>` em vez de `pnpm --filter <pacote> <script>`: este último falha por causa do caminho longo da pasta do projeto.
