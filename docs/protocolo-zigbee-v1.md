# Protocolo Zigbee v1

O Raspberry Pi coordena a rede Zigbee, da qual o ESP32-H2 participa como dispositivo final. A rede mantém uma identidade persistente, usa uma chave Zigbee de 16 bytes e só admite novos dispositivos durante o pareamento. [Operação do coordenador](deploy-raspberry-pi.md#coordenador-zigbee)

## Mensagens

No endpoint 1 do perfil Home Automation `0x0104`, o cluster privado `0xFC00` usa os comandos ZCL `0x00` para requisições do Pi, `0x01` para respostas do ESP e `0x02` para eventos do ESP. Cada comando segue em um quadro específico do cluster, sem código de fabricante e com a resposta padrão desabilitada, e carrega um `OCTET_STR` cujo primeiro byte indica o comprimento do envelope.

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
| `7 lock` | Slot `FF`, sem dados | Um byte `1`, estado travado |

O estado informado pelo firmware acompanha a posição comandada do servo, com `0` para destravada e `1` para travada. Em caso de erro, a resposta contém apenas o código do resultado. Os códigos são `0` sucesso, `1` slot ocupado, `2` slot vazio, `3` relógio inválido, `4` prazo inválido, `5` contador antigo, `6` dados inválidos e `7` falha de persistência ou mecanismo.

Os eventos usam prazo 0 e são numerados a partir de 1 na sessão estabelecida por `listSlots`. O evento `1 status` leva o slot `FF` e um byte de estado, enquanto `2 access` leva o slot `0..9` ou `FF` e dois bytes que indicam o método (`0` TOTP, `1` RFID) e o resultado (`0` sucesso, `1` falha). O Pi registra os acessos pelo horário de recebimento e acrescenta ao histórico o resultado de cada tentativa de destravamento remoto. O travamento remoto e o automático atualizam o estado, sem acrescentar uma entrada de acesso.

## Sincronização e tempo

- Nos comandos numerados, o Pi reserva um contador crescente de 32 bits no SQLite e o ESP deve persistir o novo valor antes de responder com sucesso ou aplicar o comando. A ponte pode retransmitir o mesmo envelope por até 10 s, em intervalos de 500 ms, e o ESP pode devolver a resposta em cache sem repetir a ação. O esgotamento do contador ou a perda de estado exige recuperação coordenada.
- `listSlots` usa um contador novo, dispensa relógio válido e estabelece uma sessão nova de eventos. O Pi sincroniza no início e na reconexão. Se `readStatus` detectar perda da sessão, o ciclo seguinte restabelece os eventos com `listSlots`.
- `readStatus` é uma leitura autenticada com desafio novo. O contador zero é reservado para esse comando, que preserva o contador persistente, o cache e a sessão de eventos. O Pi compartilha até uma consulta por segundo entre as abas e dá prioridade aos demais comandos. Firmware sem suporte ao opcode 6 pode rejeitar o contador zero como antigo ou repetido.
- Para cadastrar, remover, destravar ou travar, o Pi exige sincronização por NTP e envia um prazo de 10 s, que o contrato exige que o ESP valide. O coordenador também fornece a hora pelo cluster Time `0x000A` e sinaliza quando ela é inválida. A fechadura usa essa hora para validar códigos TOTP de seis dígitos, com HMAC-SHA1, segredo de 32 bytes e período de 30 s.
- A edição de nomes é local ao Pi, enquanto cadastros e remoções só chegam à réplica após confirmação da fechadura. Se a confirmação se perder, sincronize os slots antes de novas alterações. Assim o Pi recupera a lista de posições ocupadas sem acessar os segredos TOTP.

## Travamento automático e repouso

Cerca de 10 s depois de destravar, o firmware volta a acionar a trava, mesmo durante uma sessão ativa no painel. O relógio do sono profundo é independente e reinicia a cada tecla processada, acionamento do botão interno ou pedido Zigbee autenticado, inclusive `readStatus`. A placa pode entrar em sono profundo após cerca de 20 s sem atividade, quando a trava estiver acionada. Como o rádio fica desligado nesse modo, as retransmissões só podem chegar depois que o teclado ou o botão interno despertar a placa e ela retornar à rede. [Temporização no firmware](../fechadura/main/smart_entry_main.c) · [Configuração do sono](../fechadura/main/sleep.c)

## Validação do firmware

O código do ESP ainda tem pendências para uso real.

- O primeiro boot com NVS vazia pode falhar porque a inicialização do contador retorna o erro original de chave ausente. [Inicialização do banco](../fechadura/main/db.c)
- O `sdkconfig` seleciona a biblioteca de coordenador ou roteador. A configuração precisa corresponder ao papel de dispositivo final. [Configuração ESP-IDF](../fechadura/sdkconfig)
- O servidor ecoa o prazo sem validá-lo. O firmware ainda contém uma chave de aplicação de teste, usuários de teste e logs de códigos TOTP. [Servidor Zigbee](../fechadura/main/communication/data_stream_server.c) · [Armazenamento da chave](../fechadura/main/communication/storage.c)

O travamento remoto pelo painel foi validado em bancada. A validação também deve cobrir o boot, o pareamento, o travamento automático, a entrega de eventos após o despertar e o efeito das consultas de estado na autonomia.
