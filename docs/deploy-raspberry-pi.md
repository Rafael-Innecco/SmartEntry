# Operação do SmartEntry

O monorepo em `raspberry_pi/` reúne o [painel web](../raspberry_pi/apps/web/) e o [serviço Zigbee](../raspberry_pi/apps/zigbee/). No Raspberry Pi, o Caddy recebe as conexões HTTPS e as encaminha ao painel Next.js em `127.0.0.1:3000`. Para consultar ou comandar a trava, o painel chama o serviço em `127.0.0.1:4000`, que conversa com o ESP32-H2 pelo dongle e mantém no SQLite o estado, a lista de usuários e o histórico de acessos. A fechadura guarda os segredos TOTP e valida os códigos digitados no teclado. [Protocolo Zigbee](protocolo-zigbee-v1.md)

## Desenvolvimento local

Use Node 22.13+ e pnpm 12.4.2. Na pasta [`raspberry_pi/`](../raspberry_pi/), instale as dependências e gere a senha do painel.

```bash
pnpm install --frozen-lockfile
pnpm --dir apps/web hash-password
```

Cole as variáveis geradas em `apps/web/.env.local`. Rode `pnpm dev` e abra `http://localhost:3000`. O simulador é o transporte padrão. Para as verificações locais, use `pnpm test`, `pnpm typecheck` e `pnpm lint`.

## Publicar o painel pré-compilado

Na mesma pasta, com as dependências instaladas, execute `node deploy/build-web-release.mjs`. O pacote sai em `dist/smart-entry-web.tar.gz`. O Pi usa suas próprias dependências Linux ARM64 e precisa ter o mesmo `pnpm-lock.yaml`.

```bash
scp dist/smart-entry-web.tar.gz deploy/install-web-release.sh smentrywifi@192.168.0.141:
ssh -t smentrywifi@192.168.0.141 'sudo bash ~/install-web-release.sh ~/smart-entry-web.tar.gz'
```

Ajuste o host e o usuário SSH à instalação. O instalador reinicia o painel e restaura a versão anterior se a página de login falhar. Se a versão também alterar a ponte Zigbee ou as dependências, atualize o código e as dependências no Pi primeiro.

## Instalação inicial no Raspberry Pi

Use Debian ou Raspberry Pi OS de 64 bits com Node 22.13+ em `/usr/bin/node`, pnpm 12.4.2, Caddy, `rsync`, `curl`, `sqlite3` e ferramentas de compilação nativa. Execute os comandos de cópia a partir da pasta [`raspberry_pi/`](../raspberry_pi/) do checkout no Pi. O diretório de instalação é `/opt/smart-entry`.

```bash
sudo useradd --system --user-group --home-dir /var/lib/smart-entry --no-create-home --shell /usr/sbin/nologin smart-entry
sudo usermod -aG dialout smart-entry
sudo install -d -o root -g root -m 700 /etc/smart-entry
sudo install -d -o smart-entry -g smart-entry -m 700 /var/lib/smart-entry
sudo install -d -o "$(id -un)" -g "$(id -gn)" -m 755 /opt/smart-entry
rsync -a --exclude=node_modules --exclude=.next --exclude=.turbo --exclude=.git --exclude='.env*' --exclude=data ./ /opt/smart-entry/
cd /opt/smart-entry
pnpm install --frozen-lockfile
pnpm --dir apps/web hash-password
```

Na primeira instalação, copie os [modelos de ambiente](../raspberry_pi/deploy/) e grave a senha e o segredo de sessão gerados em `/etc/smart-entry/web.env`. Para compilar diretamente no Pi, use o modo de memória reduzida abaixo.

```bash
sudo install -o root -g root -m 600 deploy/web.env.example /etc/smart-entry/web.env
sudo install -o root -g root -m 600 deploy/zigbee.env.example /etc/smart-entry/zigbee.env
sudoedit /etc/smart-entry/web.env
SMART_ENTRY_LOW_MEMORY_BUILD=1 NODE_OPTIONS=--max-old-space-size=512 pnpm --dir apps/web run build:pi
sudo chown -R root:root /opt/smart-entry
sudo chown -R smart-entry:smart-entry /opt/smart-entry/apps/web/.next
sudo install -m 644 deploy/smart-locker-*.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now smart-locker-zigbee smart-locker-web
```

Adapte o [Caddyfile](../raspberry_pi/deploy/Caddyfile) ao nome ou IP do Pi e aplique o bloco em `/etc/caddy/Caddyfile`. Valide com `sudo caddy validate --config /etc/caddy/Caddyfile` e habilite ou recarregue o Caddy. Para confiar no HTTPS interno, instale nos clientes o certificado raiz público do Caddy.

## Coordenador Zigbee

O NovaDigital ANT-DONGLE usa `zstack` a 115200 baud. Localize o dongle em `/dev/serial/by-id/`, obtenha o endereço IEEE da fechadura e configure [`coordinator.env.example`](../raspberry_pi/deploy/coordinator.env.example) em `/etc/smart-entry/coordinator.env`. Use `smart-entry:smart-entry` e modo `600` no arquivo. Para permitir a leitura pelo serviço, use `root:smart-entry` e modo `710` no diretório `/etc/smart-entry`. Os ambientes de produção continuam com `root:root` e modo `600`.

Pare `smart-locker-zigbee` e qualquer outro processo que use a serial antes de usar a CLI. Execute em `/opt/smart-entry/apps/zigbee`.

```bash
sudo -u smart-entry /usr/bin/node --env-file=/etc/smart-entry/coordinator.env --import tsx src/coordinator-cli.ts diagnose
```

| Subcomando | Uso |
| --- | --- |
| `init 13` | Cria a identidade de uma rede nova em diretório de estado vazio. O firmware deste checkout busca no canal 13. |
| `diagnose` | Mostra o firmware do dongle e os dispositivos conhecidos, com pareamento fechado. |
| `pair 60` | Abre uma janela de 60 segundos para o IEEE configurado. Coloque o ESP em modo de entrada na rede. |
| `probe` | Lê o cluster Basic da fechadura para confirmar comunicação. |

Para o transporte real, configure `SMART_ENTRY_TRANSPORT=zigbee` e `SMART_ENTRY_ZIGBEE_PROTOCOL=smart-entry-v1` em `zigbee.env`, junto dos dados do dongle e da fechadura. Provisione a mesma chave de aplicação de 32 bytes no ESP e no arquivo indicado por `SMART_ENTRY_LOCK_HMAC_KEY_PATH`, legível apenas por `smart-entry`, e confirme que o relógio do Pi está sincronizado por NTP antes de reiniciar a ponte. Ao atualizar o painel e a ponte, use um firmware que implemente `readStatus` e `lock` para que tanto a consulta da trava quanto o travamento remoto funcionem. [Pendências do firmware](protocolo-zigbee-v1.md#validação-do-firmware)

## Verificação e recuperação

```bash
systemctl is-active smart-locker-web smart-locker-zigbee caddy
curl --fail http://127.0.0.1:4000/health
sudo journalctl -u smart-locker-web -u smart-locker-zigbee -n 80 --no-pager
```

O botão do painel oferece **Destravar** ou **Travar** conforme o último estado recebido da fechadura. Depois de destravá-la, o firmware volta a acionar a trava após cerca de dez segundos. Se o painel informar que o comando ficou sem confirmação, confira o estado antes de repetir a ação.

Enquanto houver uma aba autenticada e visível, o Pi compartilha entre as abas uma consulta de estado por segundo, no máximo, e dá prioridade aos comandos. Essas consultas renovam o prazo de repouso enquanto a fechadura responde. Se ela estiver em sono profundo, o painel preserva o último estado recebido e orienta a pressionar uma tecla para acordá-la. O histórico se atualiza à medida que chegam novos registros de acesso.

Use **Sincronizar com a fechadura** em **Usuários** para reconciliar os slots, inclusive após um cadastro ou remoção sem confirmação. Se um cadastro tardio aparecer sem QR code, remova o slot e cadastre novamente.

Em atualizações da ponte, preserve `/etc/smart-entry`, o SQLite e todo o estado do coordenador em `/var/lib/smart-entry/zigbee`. Pare os serviços antes de copiar o estado. Restaurar um banco antigo pode fazer o contador autenticado regredir. Em caso de perda do estado, recupere a identidade da rede e reconcilie o contador com a fechadura antes de retomar o transporte real. Um `coordinator.lock` de processo ativo exige encerrar o processo que usa o dongle.

[Capturas de versões anteriores](screenshots/)
