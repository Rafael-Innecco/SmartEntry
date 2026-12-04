# Firmware da fechadura SmartEntry

O ESP32-H2 lê o teclado, valida os códigos TOTP, aciona o servo e envia estado e eventos ao Raspberry Pi por Zigbee. Digite os seis dígitos do autenticador para destravar e pressione `#` para travar.

Após cerca de 20 segundos sem atividade no teclado, a fechadura entra em sono profundo. Qualquer tecla ou o botão interno pode acordá-la. O rádio volta a responder depois que o ESP inicia e retorna à rede.

## Build e gravação

O [lockfile](dependencies.lock) registra ESP-IDF 6.1.0 e esp-zigbee-lib 2.0.4 para `esp32h2`. Com o ambiente do ESP-IDF carregado, execute dentro desta pasta.

```bash
idf.py build
idf.py -p PORT flash monitor
```

Substitua `PORT` pela porta serial da placa. Antes de usar em uma instalação, confira as [pendências de validação](../docs/protocolo-zigbee-v1.md#validação-do-firmware). O arquivo [`pytest_smart_entry.py`](pytest_smart_entry.py) ainda contém testes do exemplo Hello World e precisa ser adaptado para verificar o firmware.
