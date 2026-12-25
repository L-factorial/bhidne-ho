import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { start, snapshot } from '../src/practice/session.ts';

// Run the multiplayer scorer on the exact same physical cards as offline practice.
const reference = `
import json, sys
from dataclasses import asdict, replace
from marriage.cards import PhysicalCard, Rank, Suit
from marriage.enums import GameStatus, MeldType, QualificationRoute
from marriage.models import MarriageConfig, MarriageGameState, Meld, PlayerState
from marriage.rules import MarriageRules
from marriage.scoring import calculate_scores
from marriage.scoring_rules import SCORING_PRESETS

def card(c):
    if c['card_type'] == 'man':
        return PhysicalCard.man(int(c['card_id'][-1]))
    return PhysicalCard.standard(Suit(c['suit']), Rank(c['rank']), c['deck_index'])

def score(s):
    settings = s['config']
    rules = replace(SCORING_PRESETS[settings['scoring']], maal_requires_seen=settings['seenOnly'])
    players = tuple(PlayerState(str(i+1), tuple(map(card, p['hand'])),
        route=QualificationRoute(p['route']), has_seen_maal=p['seen'], folded=p['folded'],
        initial_tunnelas=tuple(Meld(MeldType.TUNNELA, g['card_ids']) for g in p['declared']))
        for i, p in enumerate(s['seats']))
    config = MarriageConfig(tuple(p.player_id for p in players), MarriageRules(scoring=rules))
    state = MarriageGameState(config, players, status=GameStatus.FINISHED,
        tiplu=card(s['tiplu']), winner='1', won_by_fold='winning' not in s)
    return asdict(calculate_scores(state))

print(json.dumps([score(s) for s in json.load(sys.stdin)]))
`;

test('bot results match multiplayer presets, card evidence, eligibility and fold payments', () => {
  const rounds = [], results = [];
  for (const scoring of ['standard', 'house', 'simple']) {
    for (const seenOnly of [true, false]) {
      for (const fold of [true, false]) {
        const match = start('marriage', 'normal', 4, '', { scoring, seenOnly });
        const s = match.round;
        const before = snapshot(match, 'You').marriage.public;
        assert.equal(before.tunnela_declaration_pending, true);
        assert.equal(before.scores, undefined);
        assert.equal(before.final_hands, undefined);
        const cards = [...s.stock, ...s.discard, ...s.seats.flatMap(p => p.hand)];
        const get = id => cards.find(c => c.card_id === id);
        const hands = [
          ['D1:AH', 'D0:AH', 'D0:KH', 'D1:KH', 'D0:2H', 'D1:2H', 'MAN:0'],
          ['D0:7C', 'D1:7C', 'D2:7C', 'D0:AD', 'MAN:1'],
          ['D2:KH', 'MAN:2'],
          ['D2:2H'],
        ];
        s.declaring = false;
        s.tiplu = get('D2:AH');
        s.winners = [0];
        if (!fold) s.winning = [];
        s.seats.forEach((p, i) => {
          p.hand = hands[i].map(get);
          p.route = i === 0 ? 'dublee' : i === 1 ? 'normal' : 'unqualified';
          p.seen = i < 2;
          p.folded = fold && i !== 0;
          p.declared = i === 1 ? [{ meld_type: 'tunnela', card_ids: hands[i].slice(0, 3) }] : [];
        });
        rounds.push(s);
        const result = snapshot(match, 'You').marriage.public;
        assert.equal(result.final_hands.length, 4);
        assert.equal(result.scores.players.reduce((n, p) => n + p.net_points, 0), 0);
        results.push(result.scores);
      }
    }
  }
  const expected = execFileSync(process.env.PYTHON || 'python3', ['-c', reference], {
    cwd: new URL('../../', import.meta.url), input: JSON.stringify(rounds), encoding: 'utf8',
  });
  assert.deepEqual(results, JSON.parse(expected));
});
