import type { AvatarId, PlayerState } from "../../shared/types";
import { totalOf } from "../../shared/scoring";

const SCORE_KEY = "skidespraeller_highscores_v2";
const PROFILE_KEY = "skidespraeller_profile_v2";

export interface HighScoreEntry {
  name: string;
  avatar: AvatarId;
  score: number;
  strikes: number;
  date: string;
}

export interface HeadToHead {
  boWins: number;
  vanessaWins: number;
  draws: number;
  gamesPlayed: number;
  topScores: HighScoreEntry[];
}

export function loadHighScores(): HeadToHead {
  try {
    const raw = localStorage.getItem(SCORE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<HeadToHead>;
      return {
        boWins: p.boWins ?? 0,
        vanessaWins: p.vanessaWins ?? 0,
        draws: p.draws ?? 0,
        gamesPlayed: p.gamesPlayed ?? 0,
        topScores: Array.isArray(p.topScores) ? p.topScores.slice(0, 8) : [],
      };
    }
  } catch {
    // ignore
  }
  return { boWins: 0, vanessaWins: 0, draws: 0, gamesPlayed: 0, topScores: [] };
}

export function recordGameResults(players: PlayerState[]): boolean {
  const data = loadHighScores();
  const prevTop = data.topScores[0]?.score ?? 0;
  let newRecord = false;

  data.gamesPlayed += 1;
  const ranked = players
    .map((p) => ({ p, score: totalOf(p.frames) }))
    .sort((a, b) => b.score - a.score);

  // Track classic Bo vs Vanessa head-to-head
  const bo = ranked.find((r) => r.p.avatar === "bo" || r.p.name.toLowerCase() === "bo");
  const van = ranked.find(
    (r) => r.p.avatar === "vanessa" || r.p.name.toLowerCase() === "vanessa",
  );
  if (bo && van) {
    if (bo.score > van.score) data.boWins += 1;
    else if (van.score > bo.score) data.vanessaWins += 1;
    else data.draws += 1;
  }

  const today = new Date().toLocaleDateString("da-DK", { day: "numeric", month: "short" });
  for (const r of ranked) {
    if (r.p.isAi) continue;
    if (r.score > prevTop && r.score > 0) newRecord = true;
    if (r.score > 0) {
      data.topScores.push({
        name: r.p.name,
        avatar: r.p.avatar,
        score: r.score,
        strikes: r.p.stats.strikes,
        date: today,
      });
    }
  }

  data.topScores.sort((a, b) => b.score - a.score);
  data.topScores = data.topScores.slice(0, 8);

  try {
    localStorage.setItem(SCORE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
  return newRecord;
}

export function loadSavedProfile(): { name: string; avatar: AvatarId } {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as { name?: string; avatar?: AvatarId };
      if (p.name && p.avatar) return { name: p.name, avatar: p.avatar };
    }
  } catch {
    // ignore
  }
  return { name: "Bo", avatar: "bo" };
}

export function saveProfile(name: string, avatar: AvatarId) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ name, avatar }));
  } catch {
    // ignore
  }
}
