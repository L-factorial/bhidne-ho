import { shuffle } from './cards.ts';

export type Bot = { name: string; avatar: string };

// Each row follows the numbered presets in presetAvatars.ts. Keeping names
// exclusive to a portrait also gives us a fallback if the player's name changes.
const names = {
  female: [
    ['Anita', 'Nisha'],
    ['Sita', 'Anusha'],
    ['Maya', 'Asmita'],
    ['Bina', 'Sunita'],
    ['Pratima', 'Asha'],
    ['Pooja', 'Rekha'],
    ['Rina', 'Sarita'],
    ['Srijana', 'Anjali'],
    ['Dipa', 'Sushma'],
    ['Manisha', 'Rupa'],
    ['Tara', 'Samjhana'],
    ['Nirmala', 'Gita'],
    ['Kusum', 'Prisha'],
    ['Sabina', 'Karuna'],
    ['Sneha', 'Sangita'],
  ],
  male: [
    ['Bikash', 'Ramesh'],
    ['Sunil', 'Prakash'],
    ['Arjun', 'Suman'],
    ['Kiran', 'Rajesh'],
    ['Milan', 'Nabin'],
    ['Bishal', 'Kushal'],
    ['Anil', 'Sagar'],
    ['Aakash', 'Sandeep'],
    ['Binod', 'Rajan'],
    ['Deepak', 'Roshan'],
    ['Gopal', 'Umesh'],
    ['Ashish', 'Niraj'],
    ['Bimal', 'Prabin'],
    ['Suraj', 'Nischal'],
    ['Rabin', 'Sujan'],
  ],
};
const portraits = new Map<string, string[]>(
  Object.entries(names).flatMap(([group, pairs]) =>
    pairs.map((pair, i) => [`preset:${group}_${String(i + 1).padStart(2, '0')}`, pair] as const)
  )
);

export function botName(bot: Bot, player: string) {
  if (bot.name.toLowerCase() !== player.trim().toLowerCase()) return bot.name;
  return portraits.get(bot.avatar)!.find((name) => name !== bot.name)!;
}

export function assignBots(count: number, player: string): Bot[] {
  return shuffle([...portraits.keys()])
    .slice(0, count)
    .map((avatar) => {
      const pair = portraits.get(avatar)!;
      const name = pair[Math.floor(Math.random() * pair.length)];
      return { avatar, name: botName({ avatar, name }, player) };
    });
}

export function restoreBots(saved: Bot[] | undefined, count: number): Bot[] {
  if (
    Array.isArray(saved) &&
    saved.length === count &&
    saved.every((bot) => bot && portraits.get(bot.avatar)?.includes(bot.name)) &&
    new Set(saved.map((bot) => bot.avatar)).size === count
  )
    return saved;
  // Games saved before randomized seats used these four fixed opponents.
  return ['female_03', 'male_08', 'female_11', 'male_05'].slice(0, count).map((id) => {
    const avatar = 'preset:' + id;
    return { avatar, name: portraits.get(avatar)![0] };
  });
}

// Derive a stable offline fallback from the saved seats. A late profile update
// can claim a bot's portrait, so give that bot the spare instead.
export function seatPortraits(bots: Bot[], profile?: string | null) {
  const occupied = new Set(bots.map((bot) => bot.avatar));
  const available = [...portraits.keys()].filter((uri) => !occupied.has(uri));
  const spare = available[Number(bots[0].avatar.slice(-2)) % available.length];
  const mine = profile && portraits.has(profile) ? profile : spare;
  return [mine, ...bots.map((bot) => (bot.avatar === mine ? spare : bot.avatar))];
}
