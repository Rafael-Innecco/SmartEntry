# Firmware da fechadura SmartEntry

Para destravar a fechadura, digite os seis dígitos do autenticador. O firmware volta a acionar a trava após cerca de dez segundos, mesmo que o painel mantenha a placa acordada. Antes disso, é possível travar com a tecla `#` ou pelo painel, enquanto o botão interno alterna entre os dois estados. Como o protótipo não tem sensor de porta, o ESP32-H2 reporta ao Raspberry Pi a posição comandada do servo.

Com a trava acionada, a fechadura pode entrar em sono profundo após cerca de vinte segundos sem atividade. Cada tecla processada, acionamento do botão interno ou pedido Zigbee autenticado reinicia essa contagem, de modo que as consultas do painel podem manter a placa acordada. Uma vez em sono profundo, ela desliga o rádio e só volta à rede quando o teclado ou o botão interno a desperta.

## Build e gravação

O [lockfile](dependencies.lock) registra ESP-IDF 6.1.0 e esp-zigbee-lib 2.0.4 para `esp32h2`. Com o ambiente do ESP-IDF carregado, execute dentro desta pasta.

```bash
idf.py build
idf.py -p PORT flash monitor
```

Substitua `PORT` pela porta serial da placa. Antes de usar em uma instalação, confira as [pendências de validação](../docs/protocolo-zigbee-v1.md#validação-do-firmware). O arquivo [`pytest_smart_entry.py`](pytest_smart_entry.py) ainda contém testes do exemplo Hello World e precisa ser adaptado para verificar o firmware.
