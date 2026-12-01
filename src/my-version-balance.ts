/**
 * my-version: tunable balance numbers. Change a value here and rebuild.
 */
export const MyBalance = {
  /** Boss level = the lower of (highest party level + bossOverHighest) and (average party level + bossOverAverage). Original: highest + 5. */
  bossOverHighest: 3,
  bossOverAverage: 5,

  /** Each gold reroll multiplies the price by this. Original: 2. */
  rerollGrowth: 1.5,

  /** Before a boss wave (every 10th wave): revive fainted Pokemon at this share of max HP and refill everyone's PP. 0 disables it. */
  preBossReviveHpRatio: 0.5,
};

export function fairBossLevel(partyLevels: number[]): number {
  if (!partyLevels.length) {
    return 1;
  }
  const highest = Math.max(...partyLevels);
  const average = partyLevels.reduce((a, b) => a + b, 0) / partyLevels.length;
  return Math.max(1, Math.min(highest + MyBalance.bossOverHighest, Math.round(average) + MyBalance.bossOverAverage));
}
