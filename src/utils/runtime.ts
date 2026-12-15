// Na Vercel (nuvem), ninguem deve acessar servicos externos de coleta
// diretamente: o Instagram bloqueia IP de datacenter, e a chave da Riot fica
// so no .env da maquina local. So o worker local (processo rodando na maquina
// de quem mantem o projeto) faz a coleta; a nuvem apenas registra pedidos,
// que o worker local atende no proximo ciclo.
export function isCloudDeployment() {
  return process.env.VERCEL === "1";
}
