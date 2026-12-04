# SmartEntry

Desenvolvido na disciplina PCS3858, Laboratório de Sistemas Embarcados (2026), o SmartEntry usa um ESP32-H2 para liberar o acesso por TOTP no teclado e um painel web no Raspberry Pi para comandar a trava por Zigbee e consultar o histórico de acessos.

- [Desenvolvimento, deploy e operação no Raspberry Pi](docs/deploy-raspberry-pi.md)
- [Firmware da fechadura](fechadura/README.md)
- [Protocolo Zigbee v1](docs/protocolo-zigbee-v1.md)

A [monografia](docs/monografia/main.pdf) descreve a implementação atual e reúne os ensaios de bancada com as respectivas datas. Para gerar o PDF a partir do [fonte em LaTeX](docs/monografia/main.tex), execute `tectonic -X compile main.tex` em `docs/monografia/`.

[Orientações da entrega](docs/guidelines.md)
