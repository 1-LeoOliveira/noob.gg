import type { RiotMatchDto, RiotMatchParticipantDto } from "./riotClient";

// Partida falsa no formato do Match-V5, so com os campos que o projeto usa.
// Usada pelos testes; nao e importada pelo codigo de producao.

export function fakeParticipant(
  puuid: string,
  overrides: Partial<RiotMatchParticipantDto> = {}
): RiotMatchParticipantDto {
  return {
    puuid,
    riotIdGameName: `jogador ${puuid}`,
    riotIdTagline: "BR1",
    teamId: 100,
    teamPosition: "MIDDLE",
    individualPosition: "MIDDLE",
    championId: 103,
    championName: "Ahri",
    champLevel: 16,
    win: true,
    kills: 8,
    deaths: 2,
    assists: 10,
    totalMinionsKilled: 200,
    neutralMinionsKilled: 12,
    goldEarned: 13000,
    totalDamageDealtToChampions: 25000,
    visionScore: 30,
    item0: 6655,
    item1: 3020,
    item2: 4645,
    item3: 0,
    item4: 0,
    item5: 0,
    item6: 3340,
    summoner1Id: 4,
    summoner2Id: 14,
    largestMultiKill: 2,
    gameEndedInEarlySurrender: false,
    perks: {
      statPerks: { offense: 5008, flex: 5008, defense: 5011 },
      styles: [
        { style: 8100, selections: [{ perk: 8112 }, { perk: 8139 }, { perk: 8138 }, { perk: 8135 }] },
        { style: 8200, selections: [{ perk: 8226 }, { perk: 8210 }] },
      ],
    },
    ...overrides,
  };
}

export function fakeMatch(
  matchId: string,
  participants: RiotMatchParticipantDto[],
  infoOverrides: Partial<RiotMatchDto["info"]> = {}
): RiotMatchDto {
  return {
    metadata: { matchId, participants: participants.map((p) => p.puuid) },
    info: {
      gameCreation: Date.UTC(2026, 11, 1, 20, 0, 0),
      gameStartTimestamp: Date.UTC(2026, 11, 1, 20, 1, 0),
      gameEndTimestamp: Date.UTC(2026, 11, 1, 20, 31, 0),
      gameDuration: 1800,
      gameMode: "CLASSIC",
      gameVersion: "16.24.700.1234",
      queueId: 420,
      platformId: "BR1",
      participants,
      ...infoOverrides,
    },
  };
}
