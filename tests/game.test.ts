import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import {
  applyRollToGame,
  isSplitMask,
  scoreFrames,
  totalOf,
} from "../shared/scoring.js";
import {
  computeAiThrow,
  mulberry32,
  simulateThrow,
} from "../shared/simulation.js";
import {
  FULL_RACK_MASK,
  createPlayerState,
  type ServerMsg,
} from "../shared/types.js";
import { createBowlingServer } from "../server/index.js";

test("scoring: perfect 300 game", () => {
  const frames = [
    [10], [10], [10], [10], [10], [10], [10], [10], [10], [10, 10, 10],
  ];
  const sc = scoreFrames(frames);
  assert.deepEqual(sc, [30, 60, 90, 120, 150, 180, 210, 240, 270, 300]);
  assert.equal(totalOf(frames), 300);
});

test("scoring: all spares (5/5 + 5) equals 150", () => {
  const frames = [
    [5, 5], [5, 5], [5, 5], [5, 5], [5, 5],
    [5, 5], [5, 5], [5, 5], [5, 5], [5, 5, 5],
  ];
  assert.equal(totalOf(frames), 150);
});

test("scoring: all zeros equals 0", () => {
  const frames = Array.from({ length: 10 }, () => [0, 0]);
  assert.equal(totalOf(frames), 0);
});

test("scoring: 10th frame open ends game after 2 rolls", () => {
  const players = [
    createPlayerState({ id: "a", name: "Bo", avatar: "bo", color: "#3aa0ff", isAi: false }),
  ];
  players[0].frame = 9;
  players[0].frames[9] = [4];
  const out = applyRollToGame(players, 0, FULL_RACK_MASK & ~0xf, 3, FULL_RACK_MASK & ~0x7f, false);
  assert.equal(out.gameOver, true);
  assert.equal(players[0].done, true);
});

test("isSplitMask detects 7-10 split and rejects headpin/adjacent leaves", () => {
  const pin7 = 1 << 6;
  const pin10 = 1 << 9;
  assert.equal(isSplitMask(pin7 | pin10), true); // 7-10 split!
  assert.equal(isSplitMask(1 | pin7 | pin10), false); // headpin standing
  assert.equal(isSplitMask((1 << 6) | (1 << 7)), false); // 7-8 adjacent
  assert.equal(isSplitMask(1 << 9), false); // single pin
});

test("simulation: deterministic replays with identical seed", () => {
  const input = { x: 0.08, ang: -0.005, power: 9.2, spin: -0.15 };
  const r1 = simulateThrow(input, FULL_RACK_MASK, 0, 123456);
  const r2 = simulateThrow(input, FULL_RACK_MASK, 0, 123456);
  assert.equal(r1.knocked, r2.knocked);
  assert.equal(r1.standingAfterMask, r2.standingAfterMask);
  assert.equal(r1.ballFrames.length, r2.ballFrames.length);
  assert.equal(r1.events.length, r2.events.length);
});

test("simulation: pocket throw knocks down pins and gutter registers gutter", () => {
  const pocket = simulateThrow({ x: 0.06, ang: 0.002, power: 9.5, spin: -0.05 }, FULL_RACK_MASK, 0, 42);
  assert.ok(pocket.knocked >= 4, `expected pocket hit to knock pins, got ${pocket.knocked}`);

  const gutter = simulateThrow({ x: 0.52, ang: 0.16, power: 8.5, spin: 0 }, FULL_RACK_MASK, 0, 42);
  assert.equal(gutter.knocked, 0);
  assert.equal(gutter.resultKind, "gutter");
});

test("simulation: kids mode bumpers bounce ball with boing event and prevent gutter", () => {
  const bounced = simulateThrow(
    { x: 0.52, ang: 0.16, power: 9.0, spin: 0, bumpers: true },
    FULL_RACK_MASK,
    0,
    42,
  );
  assert.notEqual(bounced.resultKind, "gutter");
  assert.ok(
    bounced.events.some((e) => e.kind === "boing"),
    "expected bumper throw to emit a boing event",
  );
});

test("simulation: AI produces valid throw inputs across levels", () => {
  const rng = mulberry32(99);
  for (const lvl of ["easy", "normal", "pro"] as const) {
    const t = computeAiThrow(FULL_RACK_MASK, lvl, rng);
    assert.ok(t.x >= -0.4 && t.x <= 0.4);
    assert.ok(t.ang >= -0.18 && t.ang <= 0.18);
    assert.ok(t.power >= 3.8 && t.power <= 11.5);
  }
});

// Helper for WebSocket integration test
function createTestClient(url: string) {
  const ws = new WebSocket(url);
  const queue: ServerMsg[] = [];
  let waiters: ((msg: ServerMsg) => void)[] = [];

  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString("utf8")) as ServerMsg;
    if (waiters.length > 0) {
      const resolve = waiters.shift()!;
      resolve(msg);
    } else {
      queue.push(msg);
    }
  });

  const open = () =>
    new Promise<void>((resolve, reject) => {
      if (ws.readyState === WebSocket.OPEN) return resolve();
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });

  const next = (predicate?: (m: ServerMsg) => boolean, timeoutMs = 4000): Promise<ServerMsg> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS message timeout")), timeoutMs);
      const check = () => {
        for (let i = 0; i < queue.length; i++) {
          if (!predicate || predicate(queue[i])) {
            clearTimeout(timer);
            const [m] = queue.splice(i, 1);
            resolve(m);
            return;
          }
        }
        waiters.push((m) => {
          if (!predicate || predicate(m)) {
            clearTimeout(timer);
            resolve(m);
          } else {
            queue.push(m);
            check();
          }
        });
      };
      check();
    });

  return {
    ws,
    open,
    next,
    send: (m: object) => ws.send(JSON.stringify(m)),
    close: () => ws.close(),
  };
}

test("multiplayer server: create, join, start, aim, throw, react, reconnect", async () => {
  const { server, close } = createBowlingServer({ timerScale: 0.02 });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

  const host = createTestClient(wsUrl);
  const guest = createTestClient(wsUrl);

  try {
    await Promise.all([host.open(), guest.open()]);

    // Host creates room
    host.send({ type: "create_room", name: "Bo", avatar: "bo" });
    const joinedHost = await host.next((m) => m.type === "room_joined");
    assert.equal(joinedHost.type, "room_joined");
    const code = joinedHost.code;
    const hostId = joinedHost.playerId;

    // Guest joins room
    guest.send({ type: "join_room", code, name: "Vanessa", avatar: "vanessa" });
    const joinedGuest = await guest.next((m) => m.type === "room_joined");
    assert.equal(joinedGuest.type, "room_joined");
    assert.equal(joinedGuest.state.players.length, 2);

    // Host receives updated room state
    const hostState = await host.next((m) => m.type === "room_state" && m.state.players.length === 2);
    assert.equal(hostState.type, "room_state");

    // Host updates profile
    host.send({ type: "update_profile", name: "Boss-Bo", avatar: "bo" });
    const profMsg = await guest.next((m) => m.type === "room_state" && m.state.players[0].name === "Boss-Bo");
    assert.equal(profMsg.type, "room_state");

    // Start game
    host.send({ type: "start_game" });
    const [hStart, gStart] = await Promise.all([
      host.next((m) => m.type === "room_state" && m.state.phase === "playing"),
      guest.next((m) => m.type === "room_state" && m.state.phase === "playing"),
    ]);
    assert.equal(hStart.type, "room_state");
    assert.equal(gStart.type, "room_state");

    // Aim sync
    host.send({ type: "aim_update", aimX: 0.14 });
    const aimMsg = await guest.next((m) => m.type === "aim_update");
    assert.equal(aimMsg.type, "aim_update");
    assert.equal(aimMsg.aimX, 0.14);

    // Throw ball -> both receive identical replay
    host.send({ type: "throw_ball", input: { x: 0.06, ang: 0.0, power: 9.2, spin: -0.1 } });
    const [hThrow, gThrow] = await Promise.all([
      host.next((m) => m.type === "throw_broadcast"),
      guest.next((m) => m.type === "throw_broadcast"),
    ]);
    assert.equal(hThrow.type, "throw_broadcast");
    assert.equal(gThrow.type, "throw_broadcast");
    assert.equal(hThrow.replay.seed, gThrow.replay.seed);
    assert.equal(hThrow.replay.knocked, gThrow.replay.knocked);

    // Wait for committed state after throw
    const afterThrow = await host.next(
      (m) => m.type === "room_state" && m.state.throwing === false && m.state.players[0].frames[0].length > 0,
    );
    assert.equal(afterThrow.type, "room_state");
    assert.equal(afterThrow.state.players[0].frames[0][0], hThrow.replay.knocked);

    // Send reaction
    guest.send({ type: "send_reaction", emoji: "🔔", text: "Koklokke!" });
    const rxMsg = await host.next((m) => m.type === "reaction");
    assert.equal(rxMsg.type, "reaction");
    assert.equal(rxMsg.reaction.emoji, "🔔");

    // Disconnect and reconnect host
    host.close();
    const guestSawDisconnect = await guest.next(
      (m) => m.type === "room_state" && m.state.players[0].connected === false,
    );
    assert.equal(guestSawDisconnect.type, "room_state");

    const host2 = createTestClient(wsUrl);
    await host2.open();
    host2.send({ type: "reconnect", code, playerId: hostId });
    const recon = await host2.next((m) => m.type === "room_joined");
    assert.equal(recon.type, "room_joined");
    assert.equal(recon.state.players[0].connected, true);
    host2.close();
  } finally {
    host.close();
    guest.close();
    await close();
  }
});
