// Build a compact course description. Only this generator and tests need src.
import { readFileSync, writeFileSync } from 'node:fs';
import { CHASE_SPAWN_PRESETS, CHECKPOINT_LIST, LEVEL_STAGES } from '../src/level/levelData.ts';
import { PHYSICS } from '../src/physics/constants.ts';

const stages = new Map(LEVEL_STAGES.map(stage => [stage.id, stage]));
const checkpoints = CHECKPOINT_LIST.map(({ id, stageId, altitude }) => {
  const stage = stages.get(stageId);
  if (stage?.type !== 'static' || stage.checkpoint?.id !== id || stage.position[1] !== altitude) {
    throw new Error('检查点与关卡不一致 ' + id);
  }
  const [x, y, z] = stage.position;
  const [width, , depth] = stage.size;
  return { id, stageId, x, y, z, width, depth };
});
if (checkpoints[0]?.id !== 'start' || checkpoints.at(-1)?.id !== 'summit' ||
    !stages.get(checkpoints.at(-1).stageId)?.isSummit) {
  throw new Error('检查点缺少起点或终点');
}
const chaseSpawns = {};
for (const [leadKey, preset] of Object.entries(CHASE_SPAWN_PRESETS)) {
  const stage = stages.get(preset.stageId);
  if (!stage) throw new Error('追逐领先出生点缺失 ' + preset.stageId);
  chaseSpawns[leadKey] = {
    leadMeters: preset.leadMeters,
    stageId: preset.stageId,
    label: preset.label,
    x: preset.spawnPos[0],
    y: stage.position[1],
    z: preset.spawnPos[2],
    spawnY: preset.spawnPos[1],
  };
}
const route = {
  footOffset: PHYSICS.PLAYER_FOOT_OFFSET,
  voidResetY: PHYSICS.VOID_RESET_Y,
  crumbleCycleMs: (PHYSICS.CRUMBLE_DELAY + PHYSICS.CRUMBLE_RESPAWN) * 1000,
  crumbleIds: LEVEL_STAGES.filter(stage => stage.type === 'crumble').map(stage => stage.id),
  checkpoints,
  chaseSpawns,
};
const file = new URL('./route.json', import.meta.url);
const contents = JSON.stringify(route, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== contents) {
    throw new Error('关卡已更改，请在 room-hub 运行 npm run generate:route 并提交 route.json');
  }
} else {
  writeFileSync(file, contents);
}
