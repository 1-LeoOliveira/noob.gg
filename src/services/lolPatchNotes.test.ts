import { describe, expect, it } from "vitest";
import { classify, latestPatchSlug, lineDirection, parseChampionChanges } from "./lolPatchNotes";

describe("lineDirection", () => {
  it("reads higher numbers as better, except costs and cooldowns", () => {
    expect(lineDirection("Damage: 8 / 16 / 24 (+25% AD) ⇒ 12 / 21 / 30 (+25% AD)")).toBe(1);
    expect(lineDirection("Clone Damage: 40 / 45% ⇒ 35 / 40%")).toBe(-1);
    expect(lineDirection("Cooldown: 130 / 110 / 90 ⇒ 130 / 120 / 110")).toBe(-1);
    expect(lineDirection("Mana Cost: 60 ⇒ 50")).toBe(1);
  });

  it("gives up when it cannot compare", () => {
    expect(lineDirection("NEW Bullets: Apply On-Hit effects")).toBe(0);
    expect(lineDirection("Ratio: 50% AD ⇒ 30% AD + 20% AP")).toBe(0);
  });
});

describe("classify", () => {
  it("trusts the numbers when they all point one way", () => {
    expect(classify("We are giving him a buff.", ["Damage: 40 ⇒ 35", "Cooldown: 10 ⇒ 12"])).toBe("nerf");
    expect(classify("", ["Armor: 30 ⇒ 32"])).toBe("buff");
  });

  it("uses the designers' words when the numbers are split", () => {
    expect(classify("This durability nerf...", ["Armor: 30 ⇒ 28", "Damage: 40 ⇒ 45"])).toBe("nerf");
    expect(classify("He was overbuffed.", ["Armor: 30 ⇒ 28", "Damage: 40 ⇒ 45"])).toBe("adjust");
  });
});

const block = (name: string, icon: string, blurb: string, h4: string, li: string) => `
<div class="patch-change-block white-stone"><div><p><a href="x"><img src="https://ddragon.leagueoflegends.com/cdn/16.23.1/img/champion/${icon}.png"></a></p>
<h3 class="change-title" id="patch-x"><a href="y">${name}</a></h3>
<blockquote class="blockquote context"><p>${blurb}</p></blockquote>
<h4 class="change-detail-title ability-title"><img src="z">${h4}</h4><ul><li><strong>Damage</strong>: ${li}</li></ul></div></div>`;

describe("parseChampionChanges", () => {
  it("reads only the Champions section, one entry per champion", () => {
    const html = `<h2 id="patch-champions">Champions</h2>
      ${block("Kai&#39;Sa", "Kaisa", "Text.", "Q - Icathian Rain", "40 / 55 ⇒ 35 / 50")}
      ${block("Wukong", "MonkeyKing", "Text.", "W - Decoy", "40% ⇒ 45%")}
      <h2 id="patch-items">Items</h2>${block("Iceborn", "X", "", "Stats", "1 ⇒ 2")}`;
    expect(parseChampionChanges(html)).toEqual([
      { id: "Kaisa", name: "Kai'Sa", change: "nerf", abilities: ["Q - Icathian Rain"] },
      { id: "MonkeyKing", name: "Wukong", change: "buff", abilities: ["W - Decoy"] },
    ]);
  });
});

describe("latestPatchSlug", () => {
  it("picks the newest patch in the list", () => {
    const html = `<a href="/en-us/news/game-updates/league-of-legends-patch-26-9-notes">
      <a href="/en-us/news/game-updates/league-of-legends-patch-26-24-notes">
      <a href="/en-us/news/game-updates/league-of-legends-patch-25-24-notes">`;
    expect(latestPatchSlug(html)).toEqual({ slug: "league-of-legends-patch-26-24-notes", major: 26, minor: 24 });
  });
});
