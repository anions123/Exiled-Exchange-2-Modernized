import { describe, expect, it } from "vitest";
import { ItemCategory } from "@/parser";
import {
  localListingCraft,
  localListingPseudo,
  localModCraftTags,
  localPreviewAffixes,
  localTradeSearchUrl,
  localPinTradeUrl,
  localNativeTitle,
  summarizeOffers,
} from "@/web/price-check/modernized";

describe("Modernized price checker", () => {
  it("only compares prices in a common currency", () => {
    const rows = [
      { priceAmount: 4, priceCurrency: "chaos" },
      { priceAmount: 1, priceCurrency: "divine" },
      { priceAmount: 2, priceCurrency: "chaos" },
      { priceAmount: 1, priceCurrency: "chaos", gone: true },
    ];
    expect(summarizeOffers(rows)).toEqual({
      low: 2, median: 3, count: 2, currency: "chaos",
    });
  });
  it("preserves server-provided pseudo totals", () => {
    const totals = [{text: "50 total maximum Life", color: 1}];
    expect(localListingPseudo({}, {pseudoMods: totals})).toBe(totals);
    expect(localListingPseudo({identified: false}, {})).toEqual([]);
  });
  it("counts hybrid affix groups instead of displayed lines", () => {
    const raw = {
      rarity: "Rare",
      identified: true,
      explicitMods: ["life", "armour", "evasion"],
      fracturedMods: ["cold resistance"],
      desecratedMods: ["chaos resistance"],
      extended: {
        mods: { explicit: [{tier: "P1"}, {tier: "P2"}], fractured: [{tier: "S1"}], desecrated: [{tier: "S2"}] },
        hashes: { explicit: [["a", [0]], ["b", [1]], ["c", [1]]], fractured: [["d", [0]]], desecrated: [["e", [0]]] },
      },
    };
    expect(localListingCraft(raw, ItemCategory.Ring).map(x => x.text)).toEqual(["Affix slots", "Empty prefixes: 1", "Empty suffixes: 1"]);
    expect(localListingCraft({...raw, extended: undefined}, ItemCategory.Ring).map(x => x.text)).toEqual(["Affix slots", "Empty affix slots: unknown"]);
    expect(localListingCraft({rarity: "Unique"}, ItemCategory.Ring)).toEqual([]);
  });
  it("preserves modifier flags and keeps mixed tier groups separate", () => {
    expect(localModCraftTags({flags: {fractured: true, desecrated: true}})).toEqual(["Fractured", "Desecrated"]);
    const groups = localPreviewAffixes({
      explicitMods: [{text: "Life", tier: "P1"}, {text: "Hybrid", tier: "P2 + S2"}],
      fracturedMods: [{text: "Cold Resistance", tier: "S1"}],
    });
    expect(groups.map(g => g.key)).toEqual(["prefixAffixes", "suffixAffixes", "otherAffixes"]);
    expect(groups[1].content[1]).toMatchObject({craftTag: "Fractured"});
  });
  it("links only to the original official search", () => {
    const url = localTradeSearchUrl("Test League", "abc123");
    expect(url).toBe("https://www.pathofexile.com/trade2/search/poe2/Test%20League/abc123");
    expect(localPinTradeUrl({localTradeUrl: url})).toBe(url);
    expect(localPinTradeUrl({localTradeUrl: url, gone: true})).toBeNull();
    expect(localPinTradeUrl({localTradeUrl: "https://example.com/trade2/search/poe2/Test/abc123"})).toBeNull();
  });
  it("uses a stable CSS module name for the item banner", () => {
    expect(localNativeTitle({rarity: "Rare", name: "Doom Circle", baseType: "Gold Ring"})).toEqual({
      className: "ee-TooltipItem-Rare-title", lines: ["Doom Circle", "Gold Ring"],
    });
  });
});
