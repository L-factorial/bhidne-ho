import type { Game } from './cards.ts';

export const options = {
  speed: ['normal', 'fast', 'slow'],
  declarations: [true, false],
  seenOnly: [true, false],
  scoring: ['standard', 'house', 'simple'],
  tunnelaBonus: [0, 5, 10],
  dubleeBonus: [0, 5, 10],
  deals: [1, 3, 5],
  weak: [false, true],
  noSpades: [false, true],
  overtrick: [0.1, 0, 0.2],
  boot: [1, 2, 5, 10],
  blind: [1, 2, 5, 10],
  raises: [1, 0, 2, 3, 4, 5],
  blindShow: [3, 0, 1, 2, 4],
  sideShow: [0, 1, 2, 3],
} as const;
export type Config = { [K in keyof typeof options]: (typeof options)[K][number] };
export const fields: Record<Game, (keyof Config)[]> = {
  marriage: ['declarations', 'seenOnly', 'scoring', 'tunnelaBonus', 'dubleeBonus'],
  callbreak: ['deals', 'weak', 'noSpades', 'overtrick'],
  flush: ['boot', 'blind', 'raises', 'blindShow', 'sideShow'],
};
export function config(input?: Partial<Config>): Config {
  const bonus = input?.scoring === 'house' ? 5 : 0;
  const defaults: Partial<Config> = { deals: 5, tunnelaBonus: bonus, dubleeBonus: bonus };
  return Object.fromEntries(
    Object.entries(options).map(([key, values]) => {
      const value = input?.[key as keyof Config];
      return [key, values.find((v) => v === value) ?? defaults[key as keyof Config] ?? values[0]];
    })
  ) as Config;
}
