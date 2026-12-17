"""Public-only turn clocks and automatic moves. Seats stay fixed for the match."""
from secrets import choice

from callbreak import GameQuery
from app.models.action import ActionCommand
from app.multiplayer.table_session import AUTO_SECONDS, random_action, required

TURN_SECONDS = 60
RECONNECT_SECONDS = 60
MAX_MISSES = 3


def schedule(game, previous, humans, now):
    turns = {}
    for seat, token in required(game).items():
        # Marriage declarations and the first draw may share the same phase.
        if game.marriage_target and game.marriage_target.adapter.snapshot()['view']['tunnela_declaration_pending']:
            token = 'declare'
        bot = game.users[int(seat)-1] not in humans
        prior = previous.get(seat)
        if prior and prior['token'] == token and prior['bot'] == bot:
            turns[seat] = prior
        else:
            turns[seat] = dict(token=token, bot=bot, deadline=now + (AUTO_SECONDS if bot else TURN_SECONDS))
    return turns


def next_deadline(turns):
    return min((t['deadline'] for t in turns.values()), default=None)


def automatic_move(host, game, seat):
    if game.marriage_target:
        _marriage_move(game, seat)
        return
    query = GameQuery(game.state)
    selection = query.get_state()['dealer_selection']
    rules = query.get_rules()
    command, payload = random_action(
        query.get_turn()['action'], legal_cards=query.get_player_view(int(seat))['legal_cards'],
        positions=selection['available_positions'] if selection else (),
        bid_min=rules['bid_min'], bid_max=rules['bid_max'])
    host._apply_player(game, int(seat), command, payload,
                       command_id=f'auto_{game.match_id}_{game.state.revision}_{seat}')
    host._apply_controllers(game)


def _marriage_move(game, seat):
    target = game.marriage_target
    actor = game.users[int(seat)-1]

    def play(command, **payload):
        target.apply(actor, ActionCommand(match_id=game.match_id, command=command,
            expected_revision=target.revision, command_id=f'auto_{target.revision}_{seat}', payload=payload))

    if target.adapter.snapshot()['view']['tunnela_declaration_pending']:
        play('DECLARE_TUNNELAS', melds=[])
        return
    # Draw and discard together so an unattended turn incurs only one miss.
    actions = target.adapter.checkpoint().get_allowed_actions(seat)
    if actions.drawable_sources:
        sources = [s.value for s in actions.drawable_sources]
        play('DRAW_CARD', source='stock' if 'stock' in sources else sources[0])
        actions = target.adapter.checkpoint().get_allowed_actions(seat)
    if actions.discardable_card_ids:
        play('DISCARD_CARD', card_id=choice(actions.discardable_card_ids))
    elif any(kind.value == 'finish' for kind in actions.kinds):
        play('FINISH')
    else:
        play('FOLD')
