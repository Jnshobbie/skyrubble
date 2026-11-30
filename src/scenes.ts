import type { Pose, Shot } from './cinematic';
// All cinematic scenes. Edit the story lines in TEXT; edit the camera moves below (each shot = duration + where the camera ends up).
// Shot fields: dur (s) | to / from {x,y,z,lx,ly} (z = distance, lx/ly = look-at point) | ease | text + who (caption) | slow (world speed, 1 = normal) | shake.
const HER = 'MIRA';                      // the lost sister (change the name here, and the lines below say "sister" - swap for "friend" if you prefer)
export const TEXT: Record<'intro' | 'boss' | 'mini' | 'win' | 'ending', Record<number, any>> = {
  intro: {
    1: ['The night the sky broke, the monsters of Skyrubble took my sister.', 'All she left me was her pistol. I will bring her home.'],
    2: ['The Hollow Forest never sleeps. Every light here is a lantern for something hungry.', 'Her scarf, caught on a branch. She came this way. She is alive.'],
    3: ['The Monster Throne. No one has ever come back from here.', `Hold on, ${HER}. I am coming.`],
  },
  boss: { 1: { who: 'ZEROMUS', line: 'Warden of the Broken Sky' }, 2: { who: 'SKELETON ELITE', line: 'Keeper of the Hollow Night' }, 3: { who: 'ZEROMUS', line: 'The Warden has come back for you' } },
  mini: { 3: { who: 'SKELETON ELITE', line: 'He guards the road to the throne' } },       // level 3: the skeleton mini-boss before the last checkpoint
  win: {
    1: 'The Warden falls. Past the clouds, a forest glows in the dark. Her trail leads there.',
    2: 'The Keeper crumbles. Beyond the trees, the monsters\' throne waits.',
    3: 'The throne is silent. Somewhere behind it, someone is calling my name.',
  },
  // finale after level 3: each line = [speaker, text]
  ending: [
    ['VANN', `${HER}...?`],
    [HER, 'You took your time.'],
    ['VANN', 'I had a few monsters in the way.'],
    [HER, 'Then let me help with the rest. Give me a sword.'],
    ['', `${HER} joins the fight. NEW CHARACTER UNLOCKED`],
  ],
};
type P = { x: number; y: number };
type Aim = () => { x: number; y: number };
const follow = (aim: Aim, dx: number, dy: number, z: number) => (): Partial<Pose> => { const a = aim(); return { x: a.x + dx, y: a.y + dy, z, lx: a.x, ly: a.y }; };   // camera that tracks the boss

/** Start of a level: sweep in from far ahead, close-up on the hero, settle on the game camera. */
export const intro = (level: number, p: P): Shot[] => {
  const t: string[] = TEXT.intro[level] ?? [];
  return [
    { dur: 3.8, from: { x: p.x + 34, y: 13, z: 38, lx: p.x + 26, ly: 7 }, to: { x: p.x + 12, y: 8, z: 25, lx: p.x + 8, ly: 5 }, ease: 'out', who: 'VANN', text: t[0] },
    { dur: 2.8, to: { x: p.x + 1.8, y: p.y + 1.6, z: 9, lx: p.x + 1.8, ly: p.y + 1.2 }, who: 'VANN', text: t[1] },
    { dur: 1.3, to: { x: p.x + 2.5, y: 5, z: 17 } },
  ];
};
/** Entering the boss arena: fly over to the boss, name card + roar shake, back to the hero. */
export const bossReveal = (level: number, p: P, aim: Aim, mini = false): Shot[] => {
  const b = TEXT[mini ? 'mini' : 'boss'][level] ?? { who: 'BOSS', line: '' };
  return [
    { dur: 2.2, to: follow(aim, -6, 1.5, 24) },
    { dur: 2.8, to: follow(aim, -3, 1, 15), ease: 'out', shake: 0.5, who: b.who, text: b.line },
    { dur: 1.5, to: { x: p.x + 2.5, y: 5, z: 17 } },
  ];
};
/** Boss starts to fall apart: slow-mo push-in, then pull back and show the victory line. */
export const bossDefeat = (level: number, aim: Aim, mini = false): Shot[] => [
  { dur: 1.5, slow: 0.3, to: follow(aim, 0, 0.5, 12), ease: 'out', shake: 0.5 },
  { dur: 2.4, slow: 1, to: follow(aim, 0, 1.5, 20), text: mini ? 'The guardian falls. The gate to the throne grinds open.' : TEXT.win[level] },
];
/** Finale after the last boss: Mira appears, they talk (TEXT.ending), she gets her sword and shows it off. `h` = what to do to Mira / the world at each beat (main.ts fills it in). */
export type EndHooks = { appear: () => void; wave: () => void; idle: () => void; sword: () => void; slash: () => void; done: () => void };
export const ending = (vann: P, mira: P, h: EndHooks): Shot[] => {
  const L = TEXT.ending as string[][], mx = (vann.x + mira.x) / 2, y = vann.y, dir = Math.sign(vann.x - mira.x) || 1;      // dir: which side of Mira Vann stands
  const two = (z: number, hgt = 2.1): Partial<Pose> => ({ x: mx, y: y + hgt, z, lx: mx, ly: y + 1.3 });
  const onMira = (z: number): Partial<Pose> => ({ x: mira.x + dir * 1.2, y: y + 1.8, z, lx: mira.x, ly: y + 1.3 });
  return [
    { dur: 2.2, from: two(24, 3), to: two(15), ease: 'out', who: L[0][0], text: L[0][1], at: h.appear },
    { dur: 3.0, to: onMira(9), who: L[1][0], text: L[1][1], at: h.wave },
    { dur: 2.8, to: two(13), who: L[2][0], text: L[2][1], at: h.idle },
    { dur: 3.4, to: onMira(8), who: L[3][0], text: L[3][1] },
    { dur: 2.0, to: two(12, 1.6), ease: 'out', at: h.sword, shake: 0.25 },
    { dur: 2.4, to: onMira(10), at: h.slash },
    { dur: 3.6, to: two(17, 2.6), ease: 'inout', who: L[4][0], text: L[4][1], at: h.done },
  ];
};
