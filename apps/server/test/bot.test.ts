import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyBid, callPartner, cardEquals, parseCard, startGame, viewFor,
  type PlayerView, type SeatIndex,
} from '@sgb/shared';
import { botBid, botCallPartner, botPlay } from '../src/bot.js';

test('Smart calls from the winning bid while the contract is still being created', () => {
  for (let seed = 0; seed < 24; seed++) {
    let state = startGame(0, seed);
    state = applyBid(state, { seat: 1, bid: { level: 1, trump: 'S' } });
    for (const seat of [2, 3, 0] as const) state = applyBid(state, { seat, bid: 'pass' });
    const view = viewFor(state, 1);
    const card = botCallPartner(view);
    const missingHonor = ['AS', 'KS', 'QS'].map(parseCard)
      .find(honor => !view.myHand.some(held => cardEquals(held, honor)));
    if (missingHonor) assert.deepEqual(card, missingHonor);
    assert.equal(callPartner(state, 1, card).phase, 'play');
  }
});

test('Smart calls a side ace when it already owns the three top trumps', () => {
  const view = viewFor(startGame(), 1);
  view.highestBid = { seat: 1, bid: { level: 1, trump: 'S' } };
  view.myHand = ['AS','KS','QS','AC'].map(parseCard);
  assert.deepEqual(botCallPartner(view), parseCard('AD'));
});

function playFourth(hand: string[], trick: string[], called: string, revealed?: SeatIndex) {
  const view: PlayerView = {
    ...viewFor(startGame(0, 1), 0),
    phase: 'play', turn: 0, myHand: hand.map(parseCard),
    contract: { declarer: 1, level: 1, trump: 'H', partnerCard: parseCard(called) },
    partnerSeatRevealed: revealed,
    currentTrick: { leader: 1, cards: trick.map((code, i) => ({
      seat: (i + 1) as SeatIndex, card: parseCard(code),
    })) },
  };
  return botPlay(view, view.myHand);
}

test('the hidden holder saves its ace when declarer is winning', () => {
  assert.deepEqual(playFourth(['AC','AS','2S'], ['QS','3S','5S'], 'AC'), parseCard('2S'));
});

test('a defender ruffs a winning ace with its lowest trump', () => {
  assert.deepEqual(playFourth(['2H','KD'], ['AC','3C','5C'], 'QS'), parseCard('2H'));
});

test('a defender saves its trump when the other defender is winning', () => {
  assert.deepEqual(playFourth(['AH','4D'], ['3C','5C','TC'], 'QS', 2), parseCard('4D'));
});

test('a defender overruffs a revealed opponent with its cheapest winning trump', () => {
  assert.deepEqual(playFourth(['2H','8H','AH','4D'], ['3C','6H','KC'], 'QS', 2), parseCard('8H'));
});

test('Smart bids 1S over 1C and passes over 1NT with the same hand', () => {
  const view = viewFor(startGame(), 0);
  view.myHand = 'AS KS QS 4S AH 5H 2H QD 7D 4D 8C 5C 3C'.split(' ').map(parseCard);
  view.highestBid = { seat: 3, bid: { level: 1, trump: 'C' } };
  assert.deepEqual(botBid(view), { level: 1, trump: 'S' });
  view.highestBid.bid.trump = 'NT';
  assert.equal(botBid(view), 'pass');
});
