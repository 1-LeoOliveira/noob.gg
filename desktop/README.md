# noob.gg no PC

App do Windows que deixa o celular, na mesma Wi-Fi, aceitar a partida, banir,
escolher o campeão e aplicar as runas e os feitiços dos Desafiantes.

O app fala com o cliente do LoL pela API local dele (a mesma que o próprio
cliente usa; não é oficial da Riot) e abre um servidor na rede de casa. O
celular entra lendo o QR code da janela; sem o código do QR ninguém conecta.

## Usar

1. Abra o `noobgg-<versão>.exe` (a pasta `release/` depois do `npm run dist`).
   Na primeira vez o Firewall do Windows pergunta: permita em **redes privadas**.
2. Leia o QR code com a câmera do celular e deixe a página aberta.
3. Abra o LoL e entre na fila. Quando a partida aparecer, o celular toca e vibra.

O aviso de partida dura uns 12 segundos. Se o celular estiver bloqueado, ligue
**Aceitar automaticamente** (na janela, na bandeja ou no celular).

## Desenvolver

```
npm install
npm start          # compila e abre o app
npm run agent      # sem janela, so o servidor
npm run agent -- --demo   # com um cliente do LoL simulado
npm test
npm run dist       # gera o .exe portatil em release/
```
