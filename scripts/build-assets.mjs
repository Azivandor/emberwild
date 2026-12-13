// Builds game-ready models in public/models/ from the original CC0 asset packs.
// Run only when adding or changing models: `node scripts/build-assets.mjs`. The outputs are committed;
// the original packs are not (see docs/CREDITS.md for where each comes from).
//
// Source folders (override with environment variables):
//   KAYKIT_ADV   KayKit Character Pack: Adventurers 1.0   (addons/kaykit_character_pack_adventures)
//   KAYKIT_SKEL  KayKit Character Pack: Skeletons 1.0     (addons/kaykit_character_pack_skeletons)
//   KAYKIT_MED   KayKit Medieval Hexagon Pack 1.0         (addons/kaykit_medieval_hexagon_pack/Assets/gltf)
//   QUAT_MON     Quaternius Ultimate Monsters, Big/glTF
//   QUAT_ANIMALS Quaternius Ultimate Animated Animals, glTF
//   KAYKIT_DUN   KayKit Dungeon Remastered 1.0          (addons/kaykit_dungeon_remastered/Assets/gltf)
//   KAYKIT_FURN  KayKit Furniture Bits 1.0              (addons/kaykit_furniture_bits/Assets/gltf)
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, resample, meshopt, mergeDocuments, unpartition } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';

const H = '/home/user/kaykit-game-assets';
const SRC = {
  adv: process.env.KAYKIT_ADV || `${H}/kaykit-character-pack-adventures-1.0/addons/kaykit_character_pack_adventures`,
  skel: process.env.KAYKIT_SKEL || `${H}/KayKit-Character-Pack-Skeletons-1.0/addons/kaykit_character_pack_skeletons`,
  med: process.env.KAYKIT_MED || `${H}/KayKit-Medieval-Hexagon-Pack-1.0/addons/kaykit_medieval_hexagon_pack/Assets/gltf`,
  mon: process.env.QUAT_MON || '/tmp/claude-0/s/420711219520/scratchpad/qz/c845e80f/glTF',
  dun: process.env.KAYKIT_DUN || `${H}/KayKit-Dungeon-Remastered-1.0/addons/kaykit_dungeon_remastered/Assets/gltf`,
  furn: process.env.KAYKIT_FURN || `${H}/KayKit-Furniture-Bits-1.0/addons/kaykit_furniture_bits/Assets/gltf`,
  mon2: process.env.QUAT_MON2 || '/tmp/claude-0/s/420711219520/scratchpad/qz/4c1ab062/glTF',
  animals: process.env.QUAT_ANIMALS || '/tmp/claude-0/s/420711219520/scratchpad/qz/07cc0da5/glTF',
};
const OUT = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'public', 'models');

// Animations kept in the shared KayKit library (the full set is ~95; unused ones only cost download size).
const KAYKIT_CLIPS = [
  'Idle', 'Idle_Combat', 'Unarmed_Idle', 'Walking_A', 'Walking_D_Skeletons', 'Running_A', 'Running_B',
  '1H_Melee_Attack_Chop', '1H_Melee_Attack_Slice_Diagonal', '1H_Melee_Attack_Slice_Horizontal', '1H_Melee_Attack_Stab',
  '2H_Melee_Attack_Chop', '2H_Melee_Attack_Slice', 'Dualwield_Melee_Attack_Chop', 'Unarmed_Melee_Attack_Punch_A',
  'Spellcast_Shoot', 'Spellcast_Raise', 'Spellcast_Long', '1H_Ranged_Shoot', '2H_Ranged_Shoot',
  'Block', 'Block_Hit', 'Dodge_Forward', 'Dodge_Backward', 'Hit_A', 'Hit_B', 'Death_A', 'Death_B', 'Death_C_Skeletons',
  'Jump_Start', 'Jump_Idle', 'Jump_Land', 'Use_Item', 'Interact', 'PickUp', 'Cheer', 'Taunt',
  'Sit_Floor_Idle', 'Sit_Chair_Idle', 'Skeletons_Awaken_Standing', 'Spawn_Ground_Skeletons',
];

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;

const kb = f => (fs.statSync(f).size / 1024).toFixed(0) + ' KB';

async function finish(doc, out) {
  await doc.transform(dedup(), prune({ keepLeaves: true }), resample(), unpartition(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await io.write(out, doc);
  console.log(path.relative(OUT, out).padEnd(28), kb(out));
}

/** Character: keep only the listed clips (or none), optionally strip clip prefixes like "CharacterArmature|". */
async function character(src, out, { clips = null, hide = [] } = {}) {
  const doc = await io.read(src);
  const root = doc.getRoot();
  for (const a of root.listAnimations()) {
    const name = a.getName().split('|').pop();
    a.setName(name);
    if (clips === 'none' || (Array.isArray(clips) && !clips.includes(name))) {
      // dispose the clip's data too; disposing only the animation leaves its keyframe buffers behind
      for (const s of a.listSamplers()) s.dispose(); // keyframe buffers can be shared; prune() drops the unused ones
      for (const c of a.listChannels()) c.dispose();
      a.dispose();
    }
  }
  for (const n of root.listNodes()) if (hide.includes(n.getName())) n.dispose();
  await finish(doc, out);
}

/** Many static props in one file. Each prop becomes a top-level node named by its key. */
async function propPack(items, out) {
  const doc = await io.read(items[0][1]);
  for (const [, src] of items.slice(1)) mergeDocuments(doc, await io.read(src));
  const root = doc.getRoot(), scene = root.getDefaultScene() ?? root.listScenes()[0];
  root.listScenes().forEach((s, i) => {
    const holder = doc.createNode(items[i][0]);
    for (const n of s.listChildren()) { s.removeChild(n); holder.addChild(n); }
    scene.addChild(holder);
    if (s !== scene) s.dispose();
  });
  root.setDefaultScene(scene);
  await finish(doc, out);
}

const A = n => `${SRC.adv}/Characters/gltf/${n}.glb`;
const S = n => `${SRC.skel}/Characters/gltf/${n}.glb`;

// Shared humanoid animation library (KayKit rig), taken from the skeleton pack because it is a superset.
await character(S('Skeleton_Minion'), `${OUT}/kaykit/anims.glb`, { clips: KAYKIT_CLIPS });
// Heroes and skeletons: meshes only, they play clips from anims.glb
for (const n of ['Knight', 'Mage', 'Barbarian', 'Rogue', 'Rogue_Hooded']) await character(A(n), `${OUT}/kaykit/${n}.glb`, { clips: 'none' });
for (const n of ['Skeleton_Minion', 'Skeleton_Warrior', 'Skeleton_Rogue', 'Skeleton_Mage']) await character(S(n), `${OUT}/kaykit/${n}.glb`, { clips: 'none' });

// Quaternius creatures carry their own animations
for (const n of ['Orc', 'Yeti', 'Demon', 'MushroomKing', 'BlueDemon']) await character(`${SRC.mon}/${n}.gltf`, `${OUT}/quaternius/${n}.glb`);
for (const n of ['Ghost']) await character(`${SRC.mon2}/${n}.gltf`, `${OUT}/quaternius/${n}.glb`);
for (const n of ['Wolf', 'Stag', 'Deer']) await character(`${SRC.animals}/${n}.gltf`, `${OUT}/quaternius/${n}.glb`);
// the horse keeps only the clips riding and grazing use; coat colours are set in code per horse
await character(`${SRC.animals}/Horse.gltf`, `${OUT}/quaternius/Horse.glb`, { clips: ['Idle', 'Idle_2', 'Idle_Headlow', 'Eating', 'Walk', 'Gallop', 'Gallop_Jump', 'Idle_HitReact1'] });

// Static props: buildings, nature, camp and village dressing, weapons for skeletons
const M = (dir, n) => [n, `${SRC.med}/${dir}/${n}.gltf`];
await propPack([
  ...['building_home_A_red', 'building_home_B_red', 'building_home_A_blue', 'building_tavern_blue', 'building_blacksmith_red',
    'building_well_blue', 'building_windmill_red', 'building_market_red', 'building_destroyed', 'building_tower_A_red', 'fence_wood_straight', 'fence_stone_straight',
    'building_church_red', 'building_home_B_blue', 'building_barracks_red', 'building_tower_B_red', 'building_stage_A',
    'building_grain', 'building_lumbermill_red', 'fence_wood_straight_gate', 'wall_straight', 'wall_straight_gate',
    // Fernhold, the green-roofed town
    'building_castle_green', 'building_tavern_green', 'building_home_A_green', 'building_home_B_green', 'building_market_green',
    'building_church_green', 'building_tower_A_green', 'building_archeryrange_green', 'building_well_green', 'building_blacksmith_green',
    'building_windmill_green', 'building_scaffolding', 'wall_corner_A_outside', 'fence_stone_straight_gate',
    // Hearthold, the blue-roofed hold in the Frozen Highlands
    'building_castle_blue', 'building_church_blue', 'building_blacksmith_blue', 'building_market_blue', 'building_barracks_blue',
    'building_tower_A_blue', 'building_tower_B_blue', 'building_mine_blue', 'building_lumbermill_blue']
    .map(n => [n, `${SRC.med}/buildings/${n.match(/_(red|blue|green)$/) ? n.split('_').pop() : 'neutral'}/${n}.gltf`]),
  ...['tree_single_A', 'tree_single_B', 'trees_A_small', 'trees_B_small', 'rock_single_A', 'rock_single_B', 'rock_single_C',
    'rock_single_D', 'rock_single_E', 'waterlily_A', 'waterplant_A'].map(n => M('decoration/nature', n)),
  ...['barrel', 'crate_A_big', 'crate_B_small', 'sack', 'tent', 'flag_red',
    'bucket_water', 'resource_lumber', 'resource_stone', 'pallet', 'target', 'wheelbarrow', 'weaponrack', 'crate_open',
    'crate_long_A', 'bucket_arrows', 'flag_yellow', 'ladder', 'flag_green', 'flag_blue'].map(n => M('decoration/props', n)),
  // interiors: walls, floors and furnishings (dungeon pack files end in .gltf.glb, a few in .glb)
  ...['floor_wood_large', 'floor_wood_large_dark', 'floor_tile_large', 'wall', 'wall_doorway', 'wall_window_closed', 'wall_corner', 'wall_shelves',
    'pillar', 'table_long', 'table_long_tablecloth_decorated_A', 'table_medium', 'table_medium_tablecloth', 'table_small_decorated_A', 'chair', 'stool',
    'barrel_large', 'barrel_small_stack', 'keg', 'keg_decorated', 'shelf_large', 'shelves', 'shelf_small_candles', 'candle_lit', 'candle_triple',
    'torch_mounted', 'banner_patternA_red', 'banner_shield_red', 'banner_thin_yellow', 'sword_shield', 'chest', 'chest_gold', 'coin_stack_medium',
    'plate_food_A', 'plate_stack', 'bottle_A_labeled_green', 'bottle_B_brown', 'box_stacked', 'crates_stacked', 'trunk_medium_A', 'bed_decorated', 'stairs_wood',
    // the barrow (a dungeon) and treasure
    'floor_dirt_large', 'floor_tile_large_rocks', 'wall_broken', 'wall_cracked', 'wall_arched', 'wall_gated', 'column', 'pillar_decorated',
    'rubble_large', 'rubble_half', 'torch_lit', 'sword_shield_broken', 'coin_stack_large', 'table_long_broken', 'candle_melted', 'bed_floor',
    'barrel_small', 'trunk_large_A', 'keyring_hanging', 'banner_patternC_green', 'floor_tile_big_spikes']
    .map(n => [n, [`${SRC.dun}/${n}.gltf.glb`, `${SRC.dun}/${n}.glb`].find(f => fs.existsSync(f)) ?? `${SRC.dun}/${n}.gltf.glb`]),
  ...['rug_rectangle_A', 'rug_oval_A', 'shelf_B_large_decorated', 'cabinet_medium_decorated', 'armchair', 'bed_single_A', 'book_set',
    'table_medium_long', 'chair_A_wood', 'pictureframe_large_A'].map(n => [n, `${SRC.furn}/${n}.gltf`]),
  ['skeleton_blade', `${SRC.skel}/Assets/gltf/Skeleton_Blade.gltf`],
  ['skeleton_shield', `${SRC.skel}/Assets/gltf/Skeleton_Shield_Small_A.gltf`],
].filter(([n, f]) => fs.existsSync(f) || (console.warn('  missing, skipped:', n), false)), `${OUT}/props.glb`);

for (const [dir, lic] of [['kaykit', `${SRC.adv}/LICENSE.txt`], ['quaternius', `${SRC.mon}/../License.txt`]])
  if (fs.existsSync(lic)) fs.copyFileSync(lic, `${OUT}/${dir}/LICENSE.txt`);
