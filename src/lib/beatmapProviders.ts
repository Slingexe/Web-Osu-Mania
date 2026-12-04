// Shared by the settings store (direct downloads) and /api/downloadBeatmap
// (proxied downloads). The proxy tries mirrors in this order.
export const BEATMAP_API_PROVIDERS = {
  "Mino (catboy.best)": "https://catboy.best/d/$setId",
  NeriNyan: "https://api.nerinyan.moe/d/$setId",
  "osu.direct": "https://osu.direct/api/d/$setId",
  Nekoha: "https://mirror.nekoha.moe/api4/download/$setId",
  // Last because its archives sometimes fail to parse
  SayoBot: "https://dl.sayobot.cn/beatmaps/download/$setId",
} as const;

export type BeatmapApiProvider = keyof typeof BEATMAP_API_PROVIDERS;
