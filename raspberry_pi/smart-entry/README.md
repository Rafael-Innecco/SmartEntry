# SmartEntry · módulo Raspberry Pi

Interface web e ponte ZigBee da fechadura SmartEntry. O plano de desenvolvimento, a arquitetura e as decisões do projeto estão em [docs/plano-desenvolvimento.md](docs/plano-desenvolvimento.md), incluindo como rodar o projeto em desenvolvimento.

As ferramentas de bancada e a configuração do NovaDigital ANT-DONGLE estão no [guia do coordenador](docs/zigbee-coordenador.md). O Pi implementa o transporte da [proposta v1](docs/protocolo-zigbee-v1.md) e o ESP32-H2 implementa parte do contrato. O simulador é a configuração padrão para desenvolvimento e para o [roteiro de instalação no Pi](docs/deploy-raspberry-pi.md). A ativação real depende de corrigir os bloqueios no firmware e validar a integração em bancada. [Achados da revisão de 27/11/2026](docs/plano-desenvolvimento.md#achados-da-revisão-de-2711)

## shadcn/ui

This is a Next.js monorepo template with shadcn/ui.

## Adding components

To add components to your app, run the following command at the root of your `web` app:

```bash
pnpm dlx shadcn@latest add button -c apps/web
```

This will place the ui components in the `packages/ui/src/components` directory.

## Using components

To use the components in your app, import them from the `ui` package.

```tsx
import { Button } from "@workspace/ui/components/button";
```
