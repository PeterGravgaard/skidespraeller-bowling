import type { PlayerState, ThrowResultKind } from "../../shared/types";

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function localBanter(
  players: PlayerState[],
  cur: number,
  resultKind: ThrowResultKind,
  knocked: number,
  streakCount: number,
): { who: number; text: string } | null {
  const me = players[cur];
  const otherIdx = players.length > 1 ? (cur + 1) % players.length : cur;
  const isVanessaOther = players[otherIdx]?.avatar === "vanessa";

  if (resultKind === "strike") {
    if (streakCount >= 3) {
      return { who: otherIdx, text: pick(["TURKEY!! Er du blevet pro?!", "STOP DIG SELV! 🦃"]) };
    }
    if (streakCount === 2) {
      return { who: otherIdx, text: pick(["DOUBLE?! Nu må det stoppe!", "To i træk! Vildt! 🔥"]) };
    }
    if (isVanessaOther) {
      return {
        who: otherIdx,
        text: pick(["HVAD?! Så du det?!", "Nej nej nej!", `Det er snyd, ${me.name}!`]),
      };
    }
    return {
      who: otherIdx,
      text: pick([`Hold da op, ${me.name}!`, "Okay, den sad lige i skabet!", "STEEERKE saker!"]),
    };
  }

  if (resultKind === "split_spare") {
    return { who: otherIdx, text: pick(["DU KLAREDE SPLITTET?! 🤯", "Helt umuligt!!"]) };
  }

  if (resultKind === "spare") {
    if (isVanessaOther) {
      return { who: otherIdx, text: pick(["Spare?! Seriøst?", "Hmm, ikke dårligt..."]) };
    }
    return { who: otherIdx, text: pick([`Flot spare, ${me.name}!`, "Stærkt samlet op!"]) };
  }

  if (resultKind === "gutter") {
    if (me.avatar === "vanessa") {
      return { who: cur, text: pick(["Hvad skete der lige?! 😳", "Kuglen ville ikke!", "Ups..."]) };
    }
    return {
      who: otherIdx,
      text: pick([
        `Haha, renden kalder, ${me.name}! 😳`,
        `Så du det?! ${me.name} i renden!`,
        `Åh nej, ${me.name}...`,
      ]),
    };
  }

  if (resultKind === "miss") {
    return { who: cur, text: pick(["Øv, lige ved siden af!", "Den gled forbi!"]) };
  }

  if (knocked >= 8) {
    return { who: cur, text: pick(["Tæt på!", "Næsten strike!"]) };
  }

  return null;
}

export function bannerForRoll(
  resultKind: ThrowResultKind,
  playerName: string,
  knocked: number,
  streakCount: number,
  leftSplit: boolean,
): { title: string; subtitle: string } {
  if (resultKind === "strike") {
    if (streakCount >= 3) {
      return { title: "TURKEY! 🦃", subtitle: `${streakCount} strikes i træk af ${playerName}!` };
    }
    if (streakCount === 2) {
      return { title: "DOUBLE! 🔥", subtitle: `To strikes i træk af ${playerName}!` };
    }
    return { title: "STRIKE! 🎳", subtitle: `${playerName} væltede alle keglerne!` };
  }
  if (resultKind === "split_spare") {
    return { title: "SPLIT KLARET! 🤯", subtitle: `Vanvittigt kast, ${playerName}!` };
  }
  if (resultKind === "spare") {
    return { title: "SPARE! ✨", subtitle: `Flot klaret, ${playerName}!` };
  }
  if (resultKind === "gutter") {
    return { title: "RENDE! 😬", subtitle: "Kuglen tog en svømmetur" };
  }
  if (resultKind === "miss") {
    return { title: "ØV! 🙈", subtitle: "Ingen kegler væltet" };
  }
  if (leftSplit) {
    return { title: `${knocked} kegler · SPLIT!`, subtitle: "Held og lykke med næste kast!" };
  }
  return {
    title: `${knocked} ${knocked === 1 ? "kegle" : "kegler"}`,
    subtitle: `${playerName} er på vej`,
  };
}
