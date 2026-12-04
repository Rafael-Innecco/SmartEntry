# Protocolo Zigbee v1

O Raspberry Pi coordena a rede Zigbee. O protocolo pressupõe o ESP32-H2 como dispositivo final. A rede mantém uma identidade persistente e usa uma chave Zigbee de 16 bytes. O ingresso fica fechado fora do pareamento. [Operação do coordenador](deploy-raspberry-pi.md#coordenador-zigbee)

## Mensagens

Perfil Home Automation `0x0104`, endpoint 1. O cluster privado `0xFC00` usa os comandos ZCL `0x00` (requisição Pi → ESP), `0x01` (resposta ESP → Pi) e `0x02` (evento ESP → Pi). São frames específicos de cluster, sem código de fabricante e com a resposta padrão desabilitada. Cada comando leva um `OCTET_STR` com um byte de comprimento seguido do envelope.

O envelope tem `37 + N` bytes, com `0 ≤ N ≤ 53`. Os inteiros são unsigned little endian.

| Offset | Bytes | Campo |
| --- | --- | --- |
| 0 | 1 | Versão `1` |
| 1 | 1 | Tipo `0` requisição, `1` resposta, `2` evento |
| 2 | 1 | Opcode ou tipo de evento |
| 3 | 1 | Slot `0..9` ou `0xFF` |
| 4 | 4 | Contador do comando ou sequência de evento |
| 8 | 8 | Sessão ou desafio de leitura |
| 16 | 4 | Prazo Unix UTC em segundos ou `0` |
| 20 | 1 | Comprimento `N` |
| 21 | N | Dados |
| 21 + N | 16 | Tag HMAC |

A tag usa os primeiros 16 bytes de HMAC-SHA1 com a chave de aplicação de 32 bytes. A entrada é `ASCII("SmartEntry/v1") || 0x00 || IEEE_do_ESP_em_big_endian || envelope_sem_tag`. Respostas repetem opcode, slot, contador, sessão e prazo da requisição. O Pi só aceita respostas autenticadas que correspondam ao pedido pendente. [Vetor de interoperabilidade](../raspberry_pi/apps/zigbee/src/fixtures/lock-protocol-v1.json)

## Comandos e eventos

O primeiro byte da resposta indica o resultado. A tabela lista os bytes que seguem um resultado de sucesso.

| Opcode | Requisição | Dados após sucesso |
| --- | --- | --- |
| `1 listSlots` | Slot `FF`, prazo 0, sem dados | Estado, contagem e 10 posições para IDs únicos de slots TOTP, preenchidas com `FF` após a contagem |
| `2 setUser` | Slot 0 a 9, segredo TOTP de 32 bytes, comprimento do nome em 1 byte e 0 a 20 bytes de UTF-8 | Vazio |
| `3 clearUser` | Slot 0 a 9, sem dados | Vazio |
| `4 unlock` | Slot `FF`, sem dados | Um byte `0`, estado destravado |
| `6 readStatus` | Slot `FF`, contador e prazo 0, desafio aleatório em sessão, sessão de eventos esperada nos 8 bytes de dados | Estado e indicador de sessão correspondente, ambos de 1 byte |

Estado `0` é destravada e `1` é travada. A confirmação representa o estado informado pelo firmware. Em erro, a resposta contém só o resultado. Os códigos são `0` sucesso, `1` slot ocupado, `2` slot vazio, `3` relógio inválido, `4` prazo inválido, `5` contador antigo, `6` dados inválidos e `7` falha de persistência ou mecanismo.

Eventos usam prazo 0, a sessão estabelecida por `listSlots` e sequência crescente a partir de 1. O evento `1 status` usa slot `FF` e um byte de estado. O evento `2 access` usa slot `0..9` ou `FF` e dois bytes, método (`0` TOTP, `1` RFID) e resultado (`0` sucesso, `1` falha). O Pi registra o horário de recebimento e registra por conta própria os destravamentos remotos.

## Sincronização e tempo

- Comandos comuns usam contador crescente de 32 bits. O Pi reserva o contador no SQLite antes do envio. O ESP deve persistir o contador antes de responder com sucesso ou aplicar efeitos. Uma retransmissão idêntica pode receber uma resposta em cache. Contador esgotado ou perda de estado exige recuperação coordenada.
- `listSlots` usa um contador novo, dispensa relógio válido e estabelece uma sessão nova de eventos. O Pi sincroniza no início e na reconexão. Se `readStatus` detectar perda da sessão, o ciclo seguinte restabelece os eventos com `listSlots`.
- `readStatus` é uma leitura autenticada com desafio novo. A leitura preserva contador persistente, cache e sessão de eventos. O Pi limita as consultas a uma por segundo, compartilhada entre abas, com prioridade para os outros comandos.
- O Pi exige NTP confirmado para cadastro, remoção e destravamento e envia um prazo de 10 s. O contrato exige que o ESP valide esse prazo. O nome dos usuários é editado na réplica do Pi. O cluster Time `0x000A` fornece a hora e sinaliza quando ela está inválida. O TOTP usa HMAC-SHA1, segredo de 32 bytes, seis dígitos e período de 30 s.
- A réplica só grava cadastro ou remoção após confirmação. Se a operação perder a confirmação, sincronize os slots antes de novas alterações. A sincronização recupera a ocupação, sem acesso aos segredos TOTP.

## Validação do firmware

O código do ESP ainda tem pendências para uso real.

- O primeiro boot com NVS vazia pode falhar porque a inicialização do contador retorna o erro original de chave ausente. [Inicialização do banco](../fechadura/main/db.c)
- O `sdkconfig` seleciona a biblioteca de coordenador ou roteador. A configuração precisa corresponder ao papel de dispositivo final. [Configuração ESP-IDF](../fechadura/sdkconfig)
- O servidor ecoa o prazo sem validá-lo. O firmware ainda contém uma chave de aplicação de teste, usuários de teste e logs de códigos TOTP. [Servidor Zigbee](../fechadura/main/communication/data_stream_server.c) · [Armazenamento da chave](../fechadura/main/communication/storage.c)

A validação em bancada deve cobrir o boot, o pareamento, o retorno do repouso, a entrega de eventos e o estado reportado após comandos. No código atual, o despertar do sono profundo é por GPIO do teclado ou do botão interno. [Configuração do sono](../fechadura/main/sleep.c) · [Transporte no Pi](../raspberry_pi/apps/zigbee/src/zigbee-lock-transport.ts)
