"""Replay a later-turn Marriage draw and show for the offline browser test."""
import asyncio
import json
import sys
from unittest.mock import patch

from marriage import create_deck
from test_hosted_checkpoints import action, engine_state, make_host, start


def deal(count, dublee):
    deck = {card.card_id: card for card in create_deck()}
    if dublee:
        pairs = ('2S', '3S', '4S', '7H', '8H', '2D', '6D', '10D')
        hand = tuple(deck.pop(f'D{i}:{face}') for face in pairs for i in range(2))
        hand += tuple(deck.pop(f'D0:{face}') for face in ('AC', '4C', '6C', '8C', 'QC'))
    else:
        hand = tuple(deck.pop(f'D0:{rank}{suit}') for suit in 'SCH' for rank in (2, 3, 4, 6, 8, 10, 'Q'))
    # After one round, both piles offer 9H. This adds a Sequence route for the Dublee hand.
    draws = (deck.pop('D0:9H'), deck.pop('D1:9H'))
    rest = tuple(deck.values())
    hands = (hand,) + tuple(rest[i * 21:(i + 1) * 21] for i in range(count - 1))
    stock = rest[(count - 1) * 21:]
    return hands, stock[:-count] + draws + stock[-count:]


async def replay(commands, scenario):
    dublee = scenario == 'dublee'
    count = 4 if dublee else 2
    host, game = await make_host('marriage', count)
    try:
        with patch('marriage.engine.deal_cards', return_value=deal(count, dublee)):
            await start(host, game)
        # Pass each player's first turn, when showing before drawing is legal.
        for i in range(0 if scenario == 'first' else count):
            await action(host, game, 'DRAW_CARD', {'source': 'stock'})
            drawn = engine_state(game).players[i].hand[-1]
            await action(host, game, 'DISCARD_CARD', {'card_id': drawn.card_id})
        for index, cmd in enumerate(commands):
            assert cmd['expected_revision'] == engine_state(game).revision
            await action(host, game, cmd['command'], cmd['payload'], user='u0')
            if scenario == 'skip-show' and index == 1:
                assert cmd['command'] == 'DISCARD_CARD'
                await action(host, game, 'DRAW_CARD', {'source': 'stock'})
                drawn = engine_state(game).players[1].hand[-1]
                await action(host, game, 'DISCARD_CARD', {'card_id': drawn.card_id})
        return await host.snapshot('room', 'u0')
    finally:
        await host.close()


if __name__ == '__main__':
    print(json.dumps(asyncio.run(replay(json.loads(sys.argv[1]), sys.argv[2]))))
