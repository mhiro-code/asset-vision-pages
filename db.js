window.ASSET_LIFELOG_DB = {
  app: {
    name: "Asset Vision",
    version: "0.1.0-clean",
    schemaVersion: 1,
    concept: "Observed facts are stored locally and visualized."
  },
  purposeMaster: [
    { id: "stability", icon: "", label: "Stability" },
    { id: "long_term", icon: "", label: "Long-term" },
    { id: "growth", icon: "", label: "Growth" }
  ],
  channels: [
    {
      id: "ideco_gold",
      displayOrder: 1,
      name: "iDeCo Gold",
      type: "retirement",
      assetClass: "gold",
      mainPurpose: "stability",
      purposes: ["stability"],
      currency: "JPY",
      color: "#c9a227",
      active: true,
      policy: "",
      note: ""
    },
    {
      id: "saison_nisa",
      displayOrder: 2,
      name: "Saison NISA",
      type: "nisa",
      assetClass: "global_fund",
      mainPurpose: "long_term",
      purposes: ["long_term"],
      currency: "JPY",
      color: "#3b82f6",
      active: true,
      policy: "",
      note: ""
    },
    {
      id: "rakuten",
      displayOrder: 3,
      name: "Rakuten",
      type: "brokerage",
      assetClass: "brokerage",
      mainPurpose: "growth",
      purposes: ["growth"],
      currency: "JPY",
      color: "#22c55e",
      active: true,
      policy: "",
      note: ""
    }
  ],
  accountDaily: [],
  holdingsDaily: [],
  marketMemos: [],
  channelMemos: []
};
